import { Pool } from 'pg';
import { v4 as uuidv4 } from 'uuid';
import {
  ActorId,
  ActorRole,
  AuditEntry,
  AuditAction,
  EntityId,
  Timestamp,
  JSON as JSONType
} from '../types';

/**
 * Audit Service
 * 
 * Handles immutable audit logging for all system operations.
 * Implements comprehensive audit trail requirements.
 */
export class AuditService {
  constructor(private readonly db: Pool) {}

  /**
   * Log authentication attempt
   * 
   * @param actorId - Actor ID attempting authentication
   * @param success - Whether authentication was successful
   * @param ipAddress - Client IP address
   * @param userAgent - Client user agent
   */
  async logAuthentication(
    actorId: ActorId,
    success: boolean,
    ipAddress: string,
    userAgent: string
  ): Promise<void> {
    const action = success ? AuditAction.LOGIN : AuditAction.ACCESS;
    const newValue = { success, timestamp: new Date().toISOString() };

    await this.createAuditEntry({
      entityId: actorId,
      entityType: 'authentication',
      actor: actorId,
      action,
      oldValue: null,
      newValue,
      ipAddress,
      userAgent,
      isSystemGenerated: false
    });
  }

  /**
   * Log actor creation
   * 
   * @param createdActorId - ID of the created actor
   * @param creatorId - ID of the actor who created the new actor
   * @param metadata - Optional metadata about the creation
   */
  async logActorCreation(createdActorId: ActorId, creatorId: ActorId, metadata?: any): Promise<void> {
    const newValue = { 
      actorId: createdActorId, 
      createdAt: new Date().toISOString(),
      ...metadata
    };

    await this.createAuditEntry({
      entityId: createdActorId,
      entityType: 'actor',
      actor: creatorId,
      action: AuditAction.CREATE,
      oldValue: null,
      newValue,
      ipAddress: '127.0.0.1', // Default for system operations
      userAgent: 'system',
      isSystemGenerated: false
    });
  }

  /**
   * Log role assignment
   * 
   * @param actorId - ID of the actor whose role is being assigned
   * @param assignedBy - ID of the actor performing the role assignment
   * @param oldRole - Previous role (null for new actors)
   * @param newRole - New role being assigned
   */
  async logRoleAssignment(
    actorId: ActorId,
    assignedBy: ActorId,
    oldRole: ActorRole | null,
    newRole: ActorRole
  ): Promise<void> {
    await this.createAuditEntry({
      entityId: actorId,
      entityType: 'actor',
      actor: assignedBy,
      action: AuditAction.ASSIGN_ROLE,
      oldValue: oldRole ? { role: oldRole } : null,
      newValue: { role: newRole, assignedAt: new Date().toISOString() },
      ipAddress: '127.0.0.1',
      userAgent: 'system',
      isSystemGenerated: false
    });
  }

  /**
   * Log data mutation
   * 
   * @param actorId - Actor performing the mutation
   * @param entityId - Entity being modified
   * @param entityType - Type of entity
   * @param action - Type of action performed
   * @param oldValue - Previous value (null for CREATE)
   * @param newValue - New value (null for DELETE)
   * @param ipAddress - Client IP address
   * @param userAgent - Client user agent
   */
  async logMutation(
    actorId: ActorId,
    entityId: EntityId,
    entityType: string,
    action: AuditAction,
    oldValue: JSONType | null,
    newValue: JSONType | null,
    ipAddress: string,
    userAgent: string
  ): Promise<void> {
    await this.createAuditEntry({
      entityId,
      entityType,
      actor: actorId,
      action,
      oldValue,
      newValue,
      ipAddress,
      userAgent,
      isSystemGenerated: false
    });
  }

  /**
   * Log system-generated operation
   * 
   * @param entityId - Entity being modified
   * @param entityType - Type of entity
   * @param action - Type of action performed
   * @param oldValue - Previous value
   * @param newValue - New value
   * @param description - Description of the system operation
   */
  async logSystemOperation(
    entityId: EntityId,
    entityType: string,
    action: AuditAction,
    oldValue: JSONType | null,
    newValue: JSONType | null,
    description: string
  ): Promise<void> {
    await this.createAuditEntry({
      entityId,
      entityType,
      actor: 'system' as ActorId,
      action,
      oldValue,
      newValue: { ...newValue, systemDescription: description },
      ipAddress: '127.0.0.1',
      userAgent: 'system',
      isSystemGenerated: true
    });
  }

  /**
   * Get audit trail for an entity
   * 
   * @param entityId - Entity ID to get audit trail for
   * @param requestingActorId - Actor requesting the audit trail (for authorization)
   * @returns Array of audit entries
   */
  async getAuditTrail(entityId: EntityId, requestingActorId: ActorId): Promise<AuditEntry[]> {
    // Note: In a full implementation, this would include authorization checks
    // to ensure the requesting actor has permission to view the audit trail
    
    const query = `
      SELECT * FROM audit_log 
      WHERE entity_id = $1 
      ORDER BY timestamp DESC
    `;

    const result = await this.db.query(query, [entityId]);
    return result.rows.map(row => this.mapDatabaseRowToAuditEntry(row));
  }

  /**
   * Get recent audit entries for monitoring
   * 
   * @param limit - Maximum number of entries to return
   * @param entityType - Optional filter by entity type
   * @returns Array of recent audit entries
   */
  async getRecentEntries(limit = 100, entityType?: string): Promise<AuditEntry[]> {
    let query = `
      SELECT * FROM audit_log 
    `;
    const params: unknown[] = [];

    if (entityType) {
      query += ' WHERE entity_type = $1';
      params.push(entityType);
    }

    query += ` ORDER BY timestamp DESC LIMIT $${params.length + 1}`;
    params.push(limit);

    const result = await this.db.query(query, params);
    return result.rows.map(row => this.mapDatabaseRowToAuditEntry(row));
  }

  /**
   * Search audit entries by actor
   * 
   * @param actorId - Actor ID to search for
   * @param startDate - Optional start date filter
   * @param endDate - Optional end date filter
   * @returns Array of audit entries
   */
  async getEntriesByActor(
    actorId: ActorId,
    startDate?: Date,
    endDate?: Date
  ): Promise<AuditEntry[]> {
    let query = 'SELECT * FROM audit_log WHERE actor_id = $1';
    const params: unknown[] = [actorId];

    if (startDate) {
      query += ` AND timestamp >= $${params.length + 1}`;
      params.push(startDate);
    }

    if (endDate) {
      query += ` AND timestamp <= $${params.length + 1}`;
      params.push(endDate);
    }

    query += ' ORDER BY timestamp DESC';

    const result = await this.db.query(query, params);
    return result.rows.map(row => this.mapDatabaseRowToAuditEntry(row));
  }

  /**
   * Create an audit entry in the database
   * 
   * @param entryData - Audit entry data
   */
  private async createAuditEntry(entryData: {
    entityId: EntityId;
    entityType: string;
    actor: ActorId;
    action: AuditAction;
    oldValue: JSONType | null;
    newValue: JSONType | null;
    ipAddress: string;
    userAgent: string;
    isSystemGenerated: boolean;
  }): Promise<void> {
    const id = uuidv4();
    const timestamp = new Date();

    const query = `
      INSERT INTO audit_log (
        id, entity_id, entity_type, actor_id, action, timestamp,
        old_value, new_value, ip_address, user_agent, is_system_generated
      ) VALUES (
        $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11
      )
    `;

    const values = [
      id,
      entryData.entityId,
      entryData.entityType,
      entryData.actor,
      entryData.action,
      timestamp,
      entryData.oldValue ? JSON.stringify(entryData.oldValue) : null,
      entryData.newValue ? JSON.stringify(entryData.newValue) : null,
      entryData.ipAddress,
      entryData.userAgent,
      entryData.isSystemGenerated
    ];

    await this.db.query(query, values);
  }

  /**
   * Map database row to AuditEntry model
   * 
   * @param row - Database row
   * @returns AuditEntry model
   */
  private mapDatabaseRowToAuditEntry(row: any): AuditEntry {
    return {
      id: row.id,
      entityId: row.entity_id,
      entityType: row.entity_type,
      actor: row.actor_id,
      action: row.action as AuditAction,
      timestamp: row.timestamp,
      oldValue: row.old_value ? JSON.parse(row.old_value) : null,
      newValue: row.new_value ? JSON.parse(row.new_value) : null,
      ipAddress: row.ip_address,
      userAgent: row.user_agent,
      isSystemGenerated: row.is_system_generated
    };
  }

  /**
   * Log a data mutation with simplified parameters (for internal service use)
   * 
   * @param actorId - ID of the actor performing the mutation
   * @param entityId - ID of the entity being mutated
   * @param action - Type of mutation action
   * @param oldValue - Previous value (for updates)
   * @param newValue - New value
   */
  async logSimpleMutation(
    actorId: ActorId,
    entityId: EntityId,
    action: string,
    oldValue: JSONType | null,
    newValue: JSONType | null
  ): Promise<void> {
    // Convert string action to AuditAction enum
    const auditAction = (AuditAction as any)[action.toUpperCase()] || AuditAction.UPDATE;

    await this.createAuditEntry({
      entityId,
      entityType: 'entity', // Generic entity type
      actor: actorId,
      action: auditAction,
      oldValue,
      newValue,
      ipAddress: '127.0.0.1', // Default for server-side operations
      userAgent: 'system', // Default for server-side operations
      isSystemGenerated: false
    });
  }
}