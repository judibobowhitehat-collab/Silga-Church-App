import { Pool } from 'pg';
import {
  Actor,
  ActorId,
  ActorRole,
  BranchId,
  DepartmentId,
  SectionId,
  HomecellId,
  LeadershipType
} from '../types';
import { ActorRepository } from '../repositories/ActorRepository';
import { AuditService } from './AuditService';

export interface AuthorityAssignment {
  actorId: ActorId;
  assignedBy: ActorId;
  assignedAt: Date;
}

export interface AuthorityValidationResult {
  isValid: boolean;
  message: string;
}

/**
 * Authority Service
 * 
 * Manages hierarchical authority relationships and validates authority delegation.
 * Enforces the strict hierarchy: Super_Admin → Admin → Leader → Usher → Member
 */
export class AuthorityService {
  constructor(
    private readonly db: Pool,
    private readonly actorRepository: ActorRepository,
    private readonly auditService: AuditService
  ) {}

  /**
   * Assign authority to an Admin for specific branches
   * 
   * @param adminId - ID of the admin to assign authority to
   * @param branchIds - Array of branch IDs to assign
   * @param assignedBy - ID of the actor making the assignment
   * @returns Validation result
   */
  async assignBranchAuthority(
    adminId: ActorId,
    branchIds: BranchId[],
    assignedBy: ActorId
  ): Promise<AuthorityValidationResult> {
    try {
      // Validate the assigner has authority
      const assigner = await this.actorRepository.findById(assignedBy);
      if (!assigner || assigner.role !== ActorRole.SUPER_ADMIN) {
        return {
          isValid: false,
          message: 'Only Super_Admin can assign branch authority'
        };
      }

      // Validate the target is an Admin
      const admin = await this.actorRepository.findById(adminId);
      if (!admin || admin.role !== ActorRole.ADMIN) {
        return {
          isValid: false,
          message: 'Branch authority can only be assigned to Admin actors'
        };
      }

      // Validate branches exist
      for (const branchId of branchIds) {
        const branchExists = await this.branchExists(branchId);
        if (!branchExists) {
          return {
            isValid: false,
            message: `Branch ${branchId} does not exist`
          };
        }
      }

      // Assign branch authority
      for (const branchId of branchIds) {
        await this.assignBranchToActor(adminId, branchId, assignedBy);
      }

      // Update actor's assigned branches
      const currentBranches = admin.assignedBranches || [];
      const newBranches = [...new Set([...currentBranches, ...branchIds])];
      await this.actorRepository.update(adminId, { assignedBranches: newBranches });

      // Log the authority assignment
      await this.auditService.logSimpleMutation(
        assignedBy,
        adminId,
        'update',
        { assignedBranches: currentBranches },
        { assignedBranches: newBranches }
      );

      return {
        isValid: true,
        message: 'Branch authority assigned successfully'
      };

    } catch (error) {
      console.error('Error assigning branch authority:', error);
      return {
        isValid: false,
        message: 'Internal error assigning branch authority'
      };
    }
  }

  /**
   * Assign a Leader to a department with proper validation
   * 
   * @param leaderId - ID of the leader to assign
   * @param departmentId - ID of the department
   * @param leadershipType - Type of leadership
   * @param assignedBy - ID of the actor making the assignment
   * @returns Validation result
   */
  async assignDepartmentLeader(
    leaderId: ActorId,
    departmentId: DepartmentId,
    leadershipType: LeadershipType,
    assignedBy: ActorId
  ): Promise<AuthorityValidationResult> {
    try {
      // Validate the assigner has authority
      const assigner = await this.actorRepository.findById(assignedBy);
      if (!assigner || !this.canAssignLeaders(assigner.role)) {
        return {
          isValid: false,
          message: 'Insufficient authority to assign department leaders'
        };
      }

      // Validate the target is a Leader
      const leader = await this.actorRepository.findById(leaderId);
      if (!leader || leader.role !== ActorRole.LEADER) {
        return {
          isValid: false,
          message: 'Department leadership can only be assigned to Leader actors'
        };
      }

      // Validate department exists and assigner has authority over it
      const department = await this.getDepartment(departmentId);
      if (!department) {
        return {
          isValid: false,
          message: 'Department does not exist'
        };
      }

      if (!await this.hasAuthorityOverDepartment(assignedBy, departmentId)) {
        return {
          isValid: false,
          message: 'Insufficient authority over this department'
        };
      }

      // Assign department leadership
      await this.assignDepartmentToActor(leaderId, departmentId, assignedBy);

      // Update department leader
      await this.updateDepartmentLeader(departmentId, leaderId);

      // Update leader's assignments and type
      const currentDepartments = leader.assignedDepartments || [];
      const newDepartments = [...new Set([...currentDepartments, departmentId])];
      
      await this.actorRepository.update(leaderId, { 
        assignedDepartments: newDepartments,
        leadershipType
      });

      // Log the authority assignment
      await this.auditService.logSimpleMutation(
        assignedBy,
        leaderId,
        'update',
        { 
          assignedDepartments: currentDepartments,
          leadershipType: leader.leadershipType
        },
        { 
          assignedDepartments: newDepartments,
          leadershipType
        }
      );

      return {
        isValid: true,
        message: 'Department leader assigned successfully'
      };

    } catch (error) {
      console.error('Error assigning department leader:', error);
      return {
        isValid: false,
        message: 'Internal error assigning department leader'
      };
    }
  }

  /**
   * Validate hierarchical authority relationships
   * 
   * @param assignerRole - Role of the actor making the assignment
   * @param targetRole - Role being assigned
   * @returns True if assignment is valid
   */
  validateHierarchicalAuthority(assignerRole: ActorRole, targetRole: ActorRole): boolean {
    const hierarchy: Record<ActorRole, ActorRole[]> = {
      [ActorRole.SUPER_ADMIN]: [
        ActorRole.SUPER_ADMIN,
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
      [ActorRole.LEADER]: [
        ActorRole.USHER,
        ActorRole.MEMBER
      ],
      [ActorRole.USHER]: [],
      [ActorRole.MEMBER]: [],
      [ActorRole.SYSTEM]: []
    };

    return hierarchy[assignerRole]?.includes(targetRole) || false;
  }

  /**
   * Check if an actor has authority over another actor
   * 
   * @param authorityActorId - ID of the actor with potential authority
   * @param targetActorId - ID of the target actor
   * @returns True if authority exists
   */
  async hasAuthorityOver(authorityActorId: ActorId, targetActorId: ActorId): Promise<boolean> {
    const authorityActor = await this.actorRepository.findById(authorityActorId);
    const targetActor = await this.actorRepository.findById(targetActorId);

    if (!authorityActor || !targetActor) {
      return false;
    }

    // Super_Admins have authority over everyone
    if (authorityActor.role === ActorRole.SUPER_ADMIN) {
      return true;
    }

    // Actors have authority over themselves
    if (authorityActorId === targetActorId) {
      return true;
    }

    // Check hierarchical authority
    if (!this.validateHierarchicalAuthority(authorityActor.role, targetActor.role)) {
      return false;
    }

    // Check scope-based authority
    return this.hasOverlappingScope(authorityActor, targetActor);
  }

  /**
   * Prevent circular authority relationships
   * 
   * @param actorId - ID of the actor being assigned authority
   * @param targetId - ID of the target receiving authority
   * @returns True if assignment would create circular relationship
   */
  async wouldCreateCircularAuthority(actorId: ActorId, targetId: ActorId): Promise<boolean> {
    // If target already has authority over actor, this would create a circle
    return await this.hasAuthorityOver(targetId, actorId);
  }

  /**
   * Get all actors under an actor's authority
   * 
   * @param actorId - ID of the actor
   * @returns Array of actors under their authority
   */
  async getActorsUnderAuthority(actorId: ActorId): Promise<Actor[]> {
    const actor = await this.actorRepository.findById(actorId);
    if (!actor) {
      return [];
    }

    // Super_Admins can see all actors
    if (actor.role === ActorRole.SUPER_ADMIN) {
      const allActors: Actor[] = [];
      for (const role of Object.values(ActorRole)) {
        const actors = await this.actorRepository.findByRole(role);
        allActors.push(...actors);
      }
      return allActors;
    }

    // Get actors based on scope and hierarchy
    const subordinateActors: Actor[] = [];

    // Get all roles this actor can have authority over
    const subordinateRoles = this.getSubordinateRoles(actor.role);

    for (const role of subordinateRoles) {
      const actors = await this.actorRepository.findByRole(role);
      const filteredActors = actors.filter(a => this.hasOverlappingScope(actor, a));
      subordinateActors.push(...filteredActors);
    }

    return subordinateActors;
  }

  /**
   * Private helper methods
   */

  private async branchExists(branchId: BranchId): Promise<boolean> {
    const query = 'SELECT id FROM branches WHERE id = $1';
    const result = await this.db.query(query, [branchId]);
    return result.rows.length > 0;
  }

  private async assignBranchToActor(actorId: ActorId, branchId: BranchId, assignedBy: ActorId): Promise<void> {
    const query = `
      INSERT INTO actor_branch_assignments (actor_id, branch_id, assigned_by, assigned_at)
      VALUES ($1, $2, $3, NOW())
      ON CONFLICT (actor_id, branch_id) DO NOTHING
    `;
    await this.db.query(query, [actorId, branchId, assignedBy]);
  }

  private async getDepartment(departmentId: DepartmentId): Promise<any> {
    const query = 'SELECT * FROM departments WHERE id = $1';
    const result = await this.db.query(query, [departmentId]);
    return result.rows[0] || null;
  }

  private async hasAuthorityOverDepartment(actorId: ActorId, departmentId: DepartmentId): Promise<boolean> {
    const actor = await this.actorRepository.findById(actorId);
    if (!actor) return false;

    // Super_Admins have authority over all departments
    if (actor.role === ActorRole.SUPER_ADMIN) return true;

    // Admins have authority over departments in their assigned branches
    if (actor.role === ActorRole.ADMIN) {
      const query = `
        SELECT d.id FROM departments d
        WHERE d.id = $1 AND d.branch_id = ANY($2)
      `;
      const result = await this.db.query(query, [departmentId, actor.assignedBranches]);
      return result.rows.length > 0;
    }

    return false;
  }

  private async assignDepartmentToActor(actorId: ActorId, departmentId: DepartmentId, assignedBy: ActorId): Promise<void> {
    const query = `
      INSERT INTO actor_department_assignments (actor_id, department_id, assigned_by, assigned_at)
      VALUES ($1, $2, $3, NOW())
      ON CONFLICT (actor_id, department_id) DO NOTHING
    `;
    await this.db.query(query, [actorId, departmentId, assignedBy]);
  }

  private async updateDepartmentLeader(departmentId: DepartmentId, leaderId: ActorId): Promise<void> {
    const query = 'UPDATE departments SET leader = $1 WHERE id = $2';
    await this.db.query(query, [leaderId, departmentId]);
  }

  private canAssignLeaders(role: ActorRole): boolean {
    return role === ActorRole.SUPER_ADMIN || role === ActorRole.ADMIN;
  }

  private hasOverlappingScope(actor1: Actor, actor2: Actor): boolean {
    // Check branch overlap
    const branchOverlap = actor1.assignedBranches.some(branch => 
      actor2.assignedBranches.includes(branch)
    );
    
    // Check department overlap
    const departmentOverlap = actor1.assignedDepartments.some(dept => 
      actor2.assignedDepartments.includes(dept)
    );

    return branchOverlap || departmentOverlap;
  }

  private getSubordinateRoles(role: ActorRole): ActorRole[] {
    const subordinates = {
      [ActorRole.SUPER_ADMIN]: [ActorRole.ADMIN, ActorRole.LEADER, ActorRole.USHER, ActorRole.MEMBER],
      [ActorRole.ADMIN]: [ActorRole.LEADER, ActorRole.USHER, ActorRole.MEMBER],
      [ActorRole.LEADER]: [ActorRole.USHER, ActorRole.MEMBER],
      [ActorRole.USHER]: [],
      [ActorRole.MEMBER]: [],
      [ActorRole.SYSTEM]: []
    };

    return subordinates[role] || [];
  }
}