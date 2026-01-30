import { Pool } from 'pg';
import { v4 as uuidv4 } from 'uuid';
import {
  Actor,
  ActorCreationData,
  ActorId,
  ActorRole,
  Timestamp,
  LeadershipType,
  BranchId,
  DepartmentId
} from '../types';

export interface DatabaseActor {
  id: string;
  username: string;
  email: string;
  role: string;
  created_by: string;
  created_at: Date;
  last_login: Date | null;
  is_active: boolean;
  password_hash: string;
  assigned_branches: string[];
  assigned_departments: string[];
  leadership_type: string | null;
}

/**
 * Actor Repository
 * 
 * Handles database operations for Actor entities.
 * Implements data access patterns for authentication and actor management.
 */
export class ActorRepository {
  constructor(private readonly db: Pool) {}

  /**
   * Find an actor by username
   * 
   * @param username - Username to search for
   * @returns Actor if found, null otherwise
   */
  async findByUsername(username: string): Promise<Actor | null> {
    const query = `
      SELECT 
        a.*,
        sr.id as suspension_id,
        sr.suspended_by,
        sr.reason as suspension_reason,
        sr.suspended_at,
        sr.lifted_at,
        sr.lifted_by,
        sr.is_active as suspension_active,
        sr.notes as suspension_notes
      FROM actors a
      LEFT JOIN suspension_records sr ON a.id = sr.suspended_actor AND sr.is_active = true
      WHERE a.username = $1
    `;

    const result = await this.db.query(query, [username]);
    
    if (result.rows.length === 0) {
      return null;
    }

    return this.mapDatabaseRowToActor(result.rows[0]);
  }

  /**
   * Find an actor by ID
   * 
   * @param id - Actor ID to search for
   * @returns Actor if found, null otherwise
   */
  async findById(id: ActorId): Promise<Actor | null> {
    const query = `
      SELECT 
        a.*,
        sr.id as suspension_id,
        sr.suspended_by,
        sr.reason as suspension_reason,
        sr.suspended_at,
        sr.lifted_at,
        sr.lifted_by,
        sr.is_active as suspension_active,
        sr.notes as suspension_notes
      FROM actors a
      LEFT JOIN suspension_records sr ON a.id = sr.suspended_actor AND sr.is_active = true
      WHERE a.id = $1
    `;

    const result = await this.db.query(query, [id]);
    
    if (result.rows.length === 0) {
      return null;
    }

    return this.mapDatabaseRowToActor(result.rows[0]);
  }

  /**
   * Create a new actor
   * 
   * @param actorData - Actor creation data with hashed password
   * @returns Created actor
   */
  async create(actorData: ActorCreationData & { passwordHash: string }): Promise<Actor> {
    const id = uuidv4();
    const now = new Date();

    const query = `
      INSERT INTO actors (
        id, username, email, role, created_by, created_at, 
        last_login, is_active, password_hash, assigned_branches, 
        assigned_departments, leadership_type
      ) VALUES (
        $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12
      ) RETURNING *
    `;

    const values = [
      id,
      actorData.username,
      actorData.email,
      actorData.role,
      actorData.createdBy || id, // Self-reference for first Super_Admin
      now,
      null, // last_login
      true, // is_active
      actorData.passwordHash,
      actorData.assignedBranches || [],
      actorData.assignedDepartments || [],
      actorData.leadershipType || null
    ];

    const result = await this.db.query(query, values);
    return this.mapDatabaseRowToActor(result.rows[0]);
  }

  /**
   * Count actors by role
   * 
   * @param role - Actor role to count
   * @returns Number of actors with the specified role
   */
  async countByRole(role: ActorRole): Promise<number> {
    const query = 'SELECT COUNT(*) as count FROM actors WHERE role = $1 AND is_active = true';
    const result = await this.db.query(query, [role]);
    return parseInt(result.rows[0].count, 10);
  }

  /**
   * Update last login timestamp for an actor
   * 
   * @param actorId - Actor ID
   * @param timestamp - Login timestamp
   */
  async updateLastLogin(actorId: ActorId, timestamp: Timestamp): Promise<void> {
    const query = 'UPDATE actors SET last_login = $1 WHERE id = $2';
    await this.db.query(query, [timestamp, actorId]);
  }

  /**
   * Update actor information
   * 
   * @param actorId - Actor ID to update
   * @param updates - Partial actor data to update
   * @returns Updated actor
   */
  async update(actorId: ActorId, updates: Partial<Actor>): Promise<Actor> {
    const setClause: string[] = [];
    const values: unknown[] = [];
    let paramIndex = 1;

    // Build dynamic SET clause based on provided updates
    if (updates.email !== undefined) {
      setClause.push(`email = $${paramIndex++}`);
      values.push(updates.email);
    }
    if (updates.role !== undefined) {
      setClause.push(`role = $${paramIndex++}`);
      values.push(updates.role);
    }
    if (updates.isActive !== undefined) {
      setClause.push(`is_active = $${paramIndex++}`);
      values.push(updates.isActive);
    }
    if (updates.assignedBranches !== undefined) {
      setClause.push(`assigned_branches = $${paramIndex++}`);
      values.push(updates.assignedBranches);
    }
    if (updates.assignedDepartments !== undefined) {
      setClause.push(`assigned_departments = $${paramIndex++}`);
      values.push(updates.assignedDepartments);
    }
    if (updates.leadershipType !== undefined) {
      setClause.push(`leadership_type = $${paramIndex++}`);
      values.push(updates.leadershipType);
    }

    if (setClause.length === 0) {
      throw new Error('No valid updates provided');
    }

    values.push(actorId);
    const query = `
      UPDATE actors 
      SET ${setClause.join(', ')} 
      WHERE id = $${paramIndex}
      RETURNING *
    `;

    const result = await this.db.query(query, values);
    
    if (result.rows.length === 0) {
      throw new Error('Actor not found');
    }

    return this.mapDatabaseRowToActor(result.rows[0]);
  }

  /**
   * Soft delete an actor (set inactive)
   * 
   * @param actorId - Actor ID to deactivate
   */
  async deactivate(actorId: ActorId): Promise<void> {
    const query = 'UPDATE actors SET is_active = false WHERE id = $1';
    await this.db.query(query, [actorId]);
  }

  /**
   * Find actors by role with optional filtering
   * 
   * @param role - Actor role to filter by
   * @param includeInactive - Whether to include inactive actors
   * @returns Array of actors matching the criteria
   */
  async findByRole(role: ActorRole, includeInactive = false): Promise<Actor[]> {
    let query = `
      SELECT 
        a.*,
        sr.id as suspension_id,
        sr.suspended_by,
        sr.reason as suspension_reason,
        sr.suspended_at,
        sr.lifted_at,
        sr.lifted_by,
        sr.is_active as suspension_active,
        sr.notes as suspension_notes
      FROM actors a
      LEFT JOIN suspension_records sr ON a.id = sr.suspended_actor AND sr.is_active = true
      WHERE a.role = $1
    `;

    const params = [role];

    if (!includeInactive) {
      query += ' AND a.is_active = true';
    }

    query += ' ORDER BY a.created_at DESC';

    const result = await this.db.query(query, params);
    return result.rows.map(row => this.mapDatabaseRowToActor(row));
  }

  /**
   * Map database row to Actor model
   * 
   * @param row - Database row
   * @returns Actor model
   */
  private mapDatabaseRowToActor(row: any): Actor {
    const suspensionRecord = row.suspension_id ? {
      id: row.suspension_id,
      suspendedActor: row.id,
      suspendedBy: row.suspended_by,
      reason: row.suspension_reason,
      suspendedAt: row.suspended_at,
      liftedAt: row.lifted_at,
      liftedBy: row.lifted_by,
      isActive: row.suspension_active,
      notes: row.suspension_notes
    } : null;

    return {
      id: row.id,
      username: row.username,
      email: row.email,
      role: row.role as ActorRole,
      createdBy: row.created_by,
      createdAt: row.created_at,
      lastLogin: row.last_login,
      isActive: row.is_active,
      passwordHash: row.password_hash,
      suspensionRecord,
      assignedBranches: row.assigned_branches || [],
      assignedDepartments: row.assigned_departments || [],
      leadershipType: row.leadership_type as LeadershipType | null
    };
  }
}