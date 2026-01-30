import { Pool } from 'pg';
import { v4 as uuidv4 } from 'uuid';
import {
  SessionInfo,
  SessionId,
  ActorId,
  Timestamp
} from '../types';

/**
 * Session Repository
 * 
 * Handles database operations for session management.
 * Implements secure session storage and validation.
 */
export class SessionRepository {
  constructor(private readonly db: Pool) {}

  /**
   * Create a new session
   * 
   * @param sessionData - Session information without ID
   * @returns Created session with generated ID
   */
  async create(sessionData: Omit<SessionInfo, 'sessionId'>): Promise<SessionInfo> {
    const sessionId = uuidv4();

    const query = `
      INSERT INTO sessions (
        id, actor_id, created_at, expires_at, is_valid, ip_address, user_agent
      ) VALUES (
        $1, $2, $3, $4, $5, $6, $7
      ) RETURNING *
    `;

    const values = [
      sessionId,
      sessionData.actorId,
      sessionData.createdAt,
      sessionData.expiresAt,
      sessionData.isValid,
      sessionData.ipAddress,
      sessionData.userAgent
    ];

    const result = await this.db.query(query, values);
    return this.mapDatabaseRowToSession(result.rows[0]);
  }

  /**
   * Find a session by token (session ID)
   * 
   * @param sessionToken - Session ID to search for
   * @returns Session if found, null otherwise
   */
  async findByToken(sessionToken: string): Promise<SessionInfo | null> {
    const query = `
      SELECT * FROM sessions 
      WHERE id = $1
    `;

    const result = await this.db.query(query, [sessionToken]);
    
    if (result.rows.length === 0) {
      return null;
    }

    return this.mapDatabaseRowToSession(result.rows[0]);
  }

  /**
   * Invalidate a session
   * 
   * @param sessionId - Session ID to invalidate
   */
  async invalidate(sessionId: SessionId): Promise<void> {
    const query = 'UPDATE sessions SET is_valid = false WHERE id = $1';
    await this.db.query(query, [sessionId]);
  }

  /**
   * Invalidate all sessions for an actor
   * 
   * @param actorId - Actor ID to invalidate all sessions for
   */
  async invalidateAllForActor(actorId: ActorId): Promise<void> {
    const query = 'UPDATE sessions SET is_valid = false WHERE actor_id = $1';
    await this.db.query(query, [actorId]);
  }

  /**
   * Clean up expired sessions
   * Removes sessions that have expired
   */
  async cleanup(): Promise<void> {
    const query = `
      DELETE FROM sessions 
      WHERE expires_at < NOW() OR is_valid = false
    `;
    await this.db.query(query);
  }

  /**
   * Find all active sessions for an actor
   * 
   * @param actorId - Actor ID to find sessions for
   * @returns Array of active sessions
   */
  async findActiveSessionsForActor(actorId: ActorId): Promise<SessionInfo[]> {
    const query = `
      SELECT * FROM sessions 
      WHERE actor_id = $1 AND is_valid = true AND expires_at > NOW()
      ORDER BY created_at DESC
    `;

    const result = await this.db.query(query, [actorId]);
    return result.rows.map(row => this.mapDatabaseRowToSession(row));
  }

  /**
   * Update session expiry time
   * 
   * @param sessionId - Session ID to update
   * @param newExpiryTime - New expiry timestamp
   */
  async updateExpiry(sessionId: SessionId, newExpiryTime: Timestamp): Promise<void> {
    const query = 'UPDATE sessions SET expires_at = $1 WHERE id = $2';
    await this.db.query(query, [newExpiryTime, sessionId]);
  }

  /**
   * Get session statistics
   * 
   * @returns Object with session counts and statistics
   */
  async getStatistics(): Promise<{
    totalSessions: number;
    activeSessions: number;
    expiredSessions: number;
  }> {
    const query = `
      SELECT 
        COUNT(*) as total_sessions,
        COUNT(CASE WHEN is_valid = true AND expires_at > NOW() THEN 1 END) as active_sessions,
        COUNT(CASE WHEN expires_at <= NOW() THEN 1 END) as expired_sessions
      FROM sessions
    `;

    const result = await this.db.query(query);
    const row = result.rows[0];

    return {
      totalSessions: parseInt(row.total_sessions, 10),
      activeSessions: parseInt(row.active_sessions, 10),
      expiredSessions: parseInt(row.expired_sessions, 10)
    };
  }

  /**
   * Map database row to SessionInfo model
   * 
   * @param row - Database row
   * @returns SessionInfo model
   */
  private mapDatabaseRowToSession(row: any): SessionInfo {
    return {
      sessionId: row.id,
      actorId: row.actor_id,
      createdAt: row.created_at,
      expiresAt: row.expires_at,
      isValid: row.is_valid,
      ipAddress: row.ip_address,
      userAgent: row.user_agent
    };
  }
}