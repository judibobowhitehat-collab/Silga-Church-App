import { Pool } from 'pg';
import { v4 as uuidv4 } from 'uuid';
import {
  ActorId,
  ActorRole,
  SuspensionRecord,
  SuspensionRecordId
} from '../types';
import { ActorRepository } from '../repositories/ActorRepository';
import { AuditService } from './AuditService';
import { DataOwnershipService } from './DataOwnershipService';
import { AuthorizationService, Permission, ResourceType } from './AuthorizationService';

export interface CreateSuspensionRequest {
  suspendedActorId: ActorId;
  reason: string;
  suspendedBy: ActorId;
  notes?: string;
}

export interface LiftSuspensionRequest {
  suspensionId: SuspensionRecordId;
  liftedBy: ActorId;
  notes?: string;
}

export interface SuspensionResult<T> {
  success: boolean;
  data?: T;
  message: string;
}

/**
 * Suspension Service
 * 
 * Manages actor suspensions with immediate access revocation and data ownership transfer.
 * Maintains permanent suspension records for audit trail purposes.
 */
export class SuspensionService {
  constructor(
    private readonly db: Pool,
    private readonly actorRepository: ActorRepository,
    private readonly auditService: AuditService,
    private readonly dataOwnershipService: DataOwnershipService,
    private readonly authorizationService: AuthorizationService
  ) {}

  /**
   * Suspend an actor with immediate access revocation
   * 
   * @param request - Suspension request
   * @returns Suspension result
   */
  async suspendActor(request: CreateSuspensionRequest): Promise<SuspensionResult<SuspensionRecord>> {
    try {
      // Check permissions
      const permission = await this.authorizationService.checkPermission({
        actorId: request.suspendedBy,
        resourceType: ResourceType.ACTOR,
        resourceId: request.suspendedActorId,
        permission: Permission.SUSPEND
      });

      if (!permission.granted) {
        return {
          success: false,
          message: permission.reason
        };
      }

      // Validate actors exist
      const suspender = await this.actorRepository.findById(request.suspendedBy);
      const suspendedActor = await this.actorRepository.findById(request.suspendedActorId);

      if (!suspender) {
        return {
          success: false,
          message: 'Suspender not found'
        };
      }

      if (!suspendedActor) {
        return {
          success: false,
          message: 'Actor to suspend not found'
        };
      }

      // Validate hierarchical authority
      if (!this.canSuspendActor(suspender.role, suspendedActor.role)) {
        return {
          success: false,
          message: `${suspender.role} cannot suspend ${suspendedActor.role} actors`
        };
      }

      // Check if actor is already suspended
      if (suspendedActor.suspensionRecord?.isActive) {
        return {
          success: false,
          message: 'Actor is already suspended'
        };
      }

      // Prevent self-suspension
      if (request.suspendedBy === request.suspendedActorId) {
        return {
          success: false,
          message: 'Cannot suspend yourself'
        };
      }

      const suspensionId = uuidv4();
      const now = new Date();

      // Begin transaction for atomic suspension
      await this.db.query('BEGIN');

      try {
        // Create suspension record
        const suspensionQuery = `
          INSERT INTO suspension_records (
            id, suspended_actor, suspended_by, reason, suspended_at, 
            lifted_at, lifted_by, is_active, notes
          )
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
          RETURNING *
        `;

        const suspensionValues = [
          suspensionId,
          request.suspendedActorId,
          request.suspendedBy,
          request.reason,
          now,
          null, // lifted_at
          null, // lifted_by
          true, // is_active
          request.notes || null
        ];

        const suspensionResult = await this.db.query(suspensionQuery, suspensionValues);
        const suspensionRecord = this.mapDatabaseRowToSuspensionRecord(suspensionResult.rows[0]);

        // Revoke all active sessions for the suspended actor
        await this.revokeActorSessions(request.suspendedActorId);

        // Transfer data ownership to immediate superior
        const newOwnerId = await this.findImmediateSuperior(suspendedActor);
        if (newOwnerId) {
          const transferredCount = await this.dataOwnershipService.transferAllOwnership(
            request.suspendedActorId,
            newOwnerId,
            request.suspendedBy
          );

          console.log(`Transferred ownership of ${transferredCount} entities from suspended actor`);
        }

        // Assign data ownership for suspension record
        await this.dataOwnershipService.assignOwnership(
          suspensionId,
          'suspension_records',
          request.suspendedBy
        );

        // Log the suspension
        await this.auditService.logSimpleMutation(
          request.suspendedBy,
          request.suspendedActorId,
          'suspend',
          { isActive: true, suspensionRecord: null },
          { 
            isActive: false, 
            suspensionRecord: {
              id: suspensionId,
              reason: request.reason,
              suspendedAt: now
            }
          }
        );

        // Notify appropriate leaders if suspending a Member or Usher
        if (suspendedActor.role === ActorRole.MEMBER || suspendedActor.role === ActorRole.USHER) {
          await this.notifyLeadersOfSuspension(suspendedActor, suspensionRecord);
        }

        await this.db.query('COMMIT');

        return {
          success: true,
          data: suspensionRecord,
          message: 'Actor suspended successfully'
        };

      } catch (error) {
        await this.db.query('ROLLBACK');
        throw error;
      }

    } catch (error) {
      console.error('Error suspending actor:', error);
      return {
        success: false,
        message: 'Internal error suspending actor'
      };
    }
  }

  /**
   * Lift suspension and restore actor permissions
   * 
   * @param request - Lift suspension request
   * @returns Lift suspension result
   */
  async liftSuspension(request: LiftSuspensionRequest): Promise<SuspensionResult<SuspensionRecord>> {
    try {
      // Get suspension record
      const suspensionRecord = await this.getSuspensionRecord(request.suspensionId);
      if (!suspensionRecord) {
        return {
          success: false,
          message: 'Suspension record not found'
        };
      }

      if (!suspensionRecord.isActive) {
        return {
          success: false,
          message: 'Suspension is already lifted'
        };
      }

      // Check permissions
      const permission = await this.authorizationService.checkPermission({
        actorId: request.liftedBy,
        resourceType: ResourceType.ACTOR,
        resourceId: suspensionRecord.suspendedActor,
        permission: Permission.SUSPEND
      });

      if (!permission.granted) {
        return {
          success: false,
          message: permission.reason
        };
      }

      // Validate lifter exists
      const lifter = await this.actorRepository.findById(request.liftedBy);
      if (!lifter) {
        return {
          success: false,
          message: 'Lifter not found'
        };
      }

      const now = new Date();

      // Update suspension record
      const updateQuery = `
        UPDATE suspension_records 
        SET lifted_at = $1, lifted_by = $2, is_active = false, notes = COALESCE($3, notes)
        WHERE id = $4
        RETURNING *
      `;

      const updateValues = [
        now,
        request.liftedBy,
        request.notes,
        request.suspensionId
      ];

      const result = await this.db.query(updateQuery, updateValues);
      const updatedRecord = this.mapDatabaseRowToSuspensionRecord(result.rows[0]);

      // Log the suspension lift
      await this.auditService.logSimpleMutation(
        request.liftedBy,
        suspensionRecord.suspendedActor,
        'restore',
        { 
          isActive: false, 
          suspensionRecord: { isActive: true }
        },
        { 
          isActive: true, 
          suspensionRecord: { 
            isActive: false, 
            liftedAt: now,
            liftedBy: request.liftedBy
          }
        }
      );

      return {
        success: true,
        data: updatedRecord,
        message: 'Suspension lifted successfully'
      };

    } catch (error) {
      console.error('Error lifting suspension:', error);
      return {
        success: false,
        message: 'Internal error lifting suspension'
      };
    }
  }

  /**
   * Get suspension history for an actor
   * 
   * @param actorId - Actor ID
   * @param requestedBy - Actor requesting the data
   * @returns Suspension history
   */
  async getSuspensionHistory(actorId: ActorId, requestedBy: ActorId): Promise<SuspensionResult<SuspensionRecord[]>> {
    try {
      // Check if requester has authority to view suspension history
      const hasAccess = await this.authorizationService.enforceHierarchicalAccess(requestedBy, actorId);
      if (!hasAccess) {
        return {
          success: false,
          message: 'No authority to view suspension history for this actor'
        };
      }

      const query = `
        SELECT * FROM suspension_records
        WHERE suspended_actor = $1
        ORDER BY suspended_at DESC
      `;

      const result = await this.db.query(query, [actorId]);
      const suspensionRecords = result.rows.map(row => 
        this.mapDatabaseRowToSuspensionRecord(row)
      );

      return {
        success: true,
        data: suspensionRecords,
        message: 'Suspension history retrieved successfully'
      };

    } catch (error) {
      console.error('Error getting suspension history:', error);
      return {
        success: false,
        message: 'Internal error retrieving suspension history'
      };
    }
  }

  /**
   * Get all active suspensions within requester's authority
   * 
   * @param requestedBy - Actor requesting the data
   * @returns Active suspensions
   */
  async getActiveSuspensions(requestedBy: ActorId): Promise<SuspensionResult<SuspensionRecord[]>> {
    try {
      const requester = await this.actorRepository.findById(requestedBy);
      if (!requester) {
        return {
          success: false,
          message: 'Requester not found'
        };
      }

      // Build query based on requester's authority
      let query = `
        SELECT sr.*, a.username as suspended_actor_name, a.role as suspended_actor_role
        FROM suspension_records sr
        JOIN actors a ON sr.suspended_actor = a.id
        WHERE sr.is_active = true
      `;

      const queryParams: any[] = [];
      let paramIndex = 1;

      // Filter based on authority scope
      if (requester.role === ActorRole.ADMIN) {
        query += ` AND (a.assigned_branches && $${paramIndex++} OR a.assigned_departments && $${paramIndex++})`;
        queryParams.push(requester.assignedBranches, requester.assignedDepartments);
      } else if (requester.role === ActorRole.LEADER) {
        query += ` AND a.assigned_departments && $${paramIndex++}`;
        queryParams.push(requester.assignedDepartments);
      }
      // Super_Admin can see all suspensions (no additional filter)

      query += ` ORDER BY sr.suspended_at DESC`;

      const result = await this.db.query(query, queryParams);
      const suspensionRecords = result.rows.map(row => ({
        ...this.mapDatabaseRowToSuspensionRecord(row),
        suspendedActorName: row.suspended_actor_name,
        suspendedActorRole: row.suspended_actor_role
      }));

      return {
        success: true,
        data: suspensionRecords,
        message: 'Active suspensions retrieved successfully'
      };

    } catch (error) {
      console.error('Error getting active suspensions:', error);
      return {
        success: false,
        message: 'Internal error retrieving active suspensions'
      };
    }
  }

  /**
   * Private helper methods
   */

  private canSuspendActor(suspenderRole: ActorRole, targetRole: ActorRole): boolean {
    const suspensionAuthority = {
      [ActorRole.SUPER_ADMIN]: [
        ActorRole.ADMIN,
        ActorRole.LEADER,
        ActorRole.USHER,
        ActorRole.MEMBER
      ],
      [ActorRole.ADMIN]: [
        ActorRole.LEADER,
        ActorRole.USHER,
        ActorRole.MEMBER
      ],
      [ActorRole.LEADER]: [],
      [ActorRole.USHER]: [],
      [ActorRole.MEMBER]: [],
      [ActorRole.SYSTEM]: []
    };

    return suspensionAuthority[suspenderRole]?.includes(targetRole) || false;
  }

  private async getSuspensionRecord(suspensionId: SuspensionRecordId): Promise<SuspensionRecord | null> {
    const query = 'SELECT * FROM suspension_records WHERE id = $1';
    const result = await this.db.query(query, [suspensionId]);
    
    if (result.rows.length === 0) {
      return null;
    }

    return this.mapDatabaseRowToSuspensionRecord(result.rows[0]);
  }

  private async revokeActorSessions(actorId: ActorId): Promise<void> {
    const query = 'UPDATE sessions SET is_active = false WHERE actor_id = $1 AND is_active = true';
    await this.db.query(query, [actorId]);
  }

  private async findImmediateSuperior(suspendedActor: any): Promise<ActorId | null> {
    // Find the immediate superior based on organizational hierarchy
    // This is a simplified implementation - in practice, you'd need more complex logic
    
    if (suspendedActor.createdBy && suspendedActor.createdBy !== suspendedActor.id) {
      return suspendedActor.createdBy;
    }

    // Fallback to finding an Admin in the same branch
    if (suspendedActor.assignedBranches.length > 0) {
      const query = `
        SELECT a.id FROM actors a
        WHERE a.role = $1 
          AND a.is_active = true
          AND a.assigned_branches @> $1
        LIMIT 1
      `;
      const result = await this.db.query(query, [ActorRole.ADMIN, suspendedActor.assignedBranches]);
      
      if (result.rows.length > 0) {
        return result.rows[0].id;
      }
    }

    // Final fallback to any Super_Admin
    const query = `
      SELECT id FROM actors 
      WHERE role = $1 AND is_active = true 
      LIMIT 1
    `;
    const result = await this.db.query(query, [ActorRole.SUPER_ADMIN]);
    
    return result.rows.length > 0 ? result.rows[0].id : null;
  }

  private async notifyLeadersOfSuspension(suspendedActor: any, suspensionRecord: SuspensionRecord): Promise<void> {
    // This would integrate with the announcement system to notify relevant leaders
    // For now, we'll just log the notification requirement
    console.log(`Notification required: Actor ${suspendedActor.username} suspended - ${suspensionRecord.reason}`);
    
    // In a full implementation, this would:
    // 1. Find leaders with authority over the suspended actor
    // 2. Create announcements or notifications for them
    // 3. Send emails or other notifications as configured
  }

  private mapDatabaseRowToSuspensionRecord(row: any): SuspensionRecord {
    return {
      id: row.id,
      suspendedActor: row.suspended_actor,
      suspendedBy: row.suspended_by,
      reason: row.reason,
      suspendedAt: row.suspended_at,
      liftedAt: row.lifted_at,
      liftedBy: row.lifted_by,
      isActive: row.is_active,
      notes: row.notes
    };
  }
}