import { Pool } from 'pg';
import { v4 as uuidv4 } from 'uuid';
import { ActorId, EntityId, Timestamp } from '../types';
import { AuditService } from './AuditService';

export interface DataOwnership {
  entityId: EntityId;
  entityType: string;
  ownerId: ActorId;
  createdAt: Timestamp;
  transferredFrom?: ActorId;
  transferredAt?: Timestamp;
}

/**
 * Data Ownership Service
 * 
 * Manages data ownership tracking and transfer logic.
 * Ensures every data entity has exactly one owner and handles
 * ownership transfer when actors are suspended or removed.
 */
export class DataOwnershipService {
  constructor(
    private readonly db: Pool,
    private readonly auditService: AuditService
  ) {}

  /**
   * Assign ownership of a data entity to an actor
   * 
   * @param entityId - ID of the data entity
   * @param entityType - Type of the data entity
   * @param ownerId - ID of the actor to assign ownership to
   * @returns Promise that resolves when ownership is assigned
   */
  async assignOwnership(
    entityId: EntityId,
    entityType: string,
    ownerId: ActorId
  ): Promise<void> {
    const query = `
      INSERT INTO data_ownership (entity_id, entity_type, owner_id, created_at)
      VALUES ($1, $2, $3, NOW())
      ON CONFLICT (entity_id, entity_type) 
      DO UPDATE SET 
        owner_id = EXCLUDED.owner_id,
        transferred_from = data_ownership.owner_id,
        transferred_at = NOW()
    `;

    await this.db.query(query, [entityId, entityType, ownerId]);

    // Log the ownership assignment
    await this.auditService.logSimpleMutation(
      ownerId,
      entityId,
      'create',
      null,
      {
        entityType,
        ownerId,
        action: 'ownership_assigned'
      }
    );
  }

  /**
   * Transfer ownership of a data entity from one actor to another
   * 
   * @param entityId - ID of the data entity
   * @param entityType - Type of the data entity
   * @param fromActorId - Current owner ID
   * @param toActorId - New owner ID
   * @param transferredBy - ID of actor performing the transfer
   * @returns Promise that resolves when ownership is transferred
   */
  async transferOwnership(
    entityId: EntityId,
    entityType: string,
    fromActorId: ActorId,
    toActorId: ActorId,
    transferredBy: ActorId
  ): Promise<void> {
    // Verify current ownership
    const currentOwnership = await this.getOwnership(entityId, entityType);
    if (!currentOwnership || currentOwnership.ownerId !== fromActorId) {
      throw new Error('Invalid ownership transfer: entity not owned by specified actor');
    }

    const query = `
      UPDATE data_ownership 
      SET 
        owner_id = $3,
        transferred_from = $4,
        transferred_at = NOW()
      WHERE entity_id = $1 AND entity_type = $2
    `;

    await this.db.query(query, [entityId, entityType, toActorId, fromActorId]);

    // Log the ownership transfer
    await this.auditService.logSimpleMutation(
      transferredBy,
      entityId,
      'update',
      { ownerId: fromActorId },
      { ownerId: toActorId, transferredFrom: fromActorId }
    );
  }

  /**
   * Get ownership information for a data entity
   * 
   * @param entityId - ID of the data entity
   * @param entityType - Type of the data entity
   * @returns Ownership information or null if not found
   */
  async getOwnership(entityId: EntityId, entityType: string): Promise<DataOwnership | null> {
    const query = `
      SELECT entity_id, entity_type, owner_id, created_at, transferred_from, transferred_at
      FROM data_ownership
      WHERE entity_id = $1 AND entity_type = $2
    `;

    const result = await this.db.query(query, [entityId, entityType]);
    
    if (result.rows.length === 0) {
      return null;
    }

    const row = result.rows[0];
    return {
      entityId: row.entity_id,
      entityType: row.entity_type,
      ownerId: row.owner_id,
      createdAt: row.created_at,
      transferredFrom: row.transferred_from,
      transferredAt: row.transferred_at
    };
  }

  /**
   * Get all entities owned by a specific actor
   * 
   * @param ownerId - ID of the owner actor
   * @returns Array of ownership records
   */
  async getEntitiesByOwner(ownerId: ActorId): Promise<DataOwnership[]> {
    const query = `
      SELECT entity_id, entity_type, owner_id, created_at, transferred_from, transferred_at
      FROM data_ownership
      WHERE owner_id = $1
      ORDER BY created_at DESC
    `;

    const result = await this.db.query(query, [ownerId]);
    
    return result.rows.map(row => ({
      entityId: row.entity_id,
      entityType: row.entity_type,
      ownerId: row.owner_id,
      createdAt: row.created_at,
      transferredFrom: row.transferred_from,
      transferredAt: row.transferred_at
    }));
  }

  /**
   * Transfer all entities owned by a suspended actor to their superior
   * 
   * @param suspendedActorId - ID of the suspended actor
   * @param newOwnerId - ID of the actor to transfer ownership to
   * @param transferredBy - ID of actor performing the transfer
   * @returns Number of entities transferred
   */
  async transferAllOwnership(
    suspendedActorId: ActorId,
    newOwnerId: ActorId,
    transferredBy: ActorId
  ): Promise<number> {
    // Get all entities owned by the suspended actor
    const ownedEntities = await this.getEntitiesByOwner(suspendedActorId);

    // Transfer each entity
    for (const ownership of ownedEntities) {
      await this.transferOwnership(
        ownership.entityId,
        ownership.entityType,
        suspendedActorId,
        newOwnerId,
        transferredBy
      );
    }

    return ownedEntities.length;
  }

  /**
   * Validate that no orphaned data entities exist
   * 
   * @returns Array of orphaned entities (should be empty)
   */
  async validateNoOrphanedEntities(): Promise<Array<{ entityId: EntityId; entityType: string }>> {
    // This would check all main entity tables to ensure they have ownership records
    // For now, we'll check the main entities from our schema
    
    const orphanedEntities: Array<{ entityId: EntityId; entityType: string }> = [];

    // Check actors
    const actorsQuery = `
      SELECT a.id 
      FROM actors a 
      LEFT JOIN data_ownership do ON a.id = do.entity_id AND do.entity_type = 'actors'
      WHERE do.entity_id IS NULL
    `;
    const actorsResult = await this.db.query(actorsQuery);
    actorsResult.rows.forEach(row => {
      orphanedEntities.push({ entityId: row.id, entityType: 'actors' });
    });

    // Check branches
    const branchesQuery = `
      SELECT b.id 
      FROM branches b 
      LEFT JOIN data_ownership do ON b.id = do.entity_id AND do.entity_type = 'branches'
      WHERE do.entity_id IS NULL
    `;
    const branchesResult = await this.db.query(branchesQuery);
    branchesResult.rows.forEach(row => {
      orphanedEntities.push({ entityId: row.id, entityType: 'branches' });
    });

    // Check departments
    const departmentsQuery = `
      SELECT d.id 
      FROM departments d 
      LEFT JOIN data_ownership do ON d.id = do.entity_id AND do.entity_type = 'departments'
      WHERE do.entity_id IS NULL
    `;
    const departmentsResult = await this.db.query(departmentsQuery);
    departmentsResult.rows.forEach(row => {
      orphanedEntities.push({ entityId: row.id, entityType: 'departments' });
    });

    return orphanedEntities;
  }

  /**
   * Prevent creation of orphaned data entities
   * This should be called before creating any new entity
   * 
   * @param entityId - ID of the entity being created
   * @param entityType - Type of the entity being created
   * @param ownerId - ID of the proposed owner
   * @returns Promise that resolves if ownership can be assigned
   */
  async validateOwnershipAssignment(
    entityId: EntityId,
    entityType: string,
    ownerId: ActorId
  ): Promise<void> {
    // Verify the proposed owner exists and is active
    const ownerQuery = 'SELECT id, is_active FROM actors WHERE id = $1';
    const ownerResult = await this.db.query(ownerQuery, [ownerId]);
    
    if (ownerResult.rows.length === 0) {
      throw new Error('Cannot assign ownership: owner actor does not exist');
    }

    if (!ownerResult.rows[0].is_active) {
      throw new Error('Cannot assign ownership: owner actor is inactive');
    }

    // Check if entity already has ownership assigned
    const existingOwnership = await this.getOwnership(entityId, entityType);
    if (existingOwnership) {
      throw new Error('Cannot assign ownership: entity already has an owner');
    }
  }
}