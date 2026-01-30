import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import { v4 as uuidv4 } from 'uuid';
import {
  Actor,
  ActorCreationData,
  Credentials,
  AuthResult,
  SessionInfo,
  ActorId,
  SessionId,
  Timestamp,
  ActorRole,
  MAX_SUPER_ADMIN_COUNT,
  SESSION_DURATION_HOURS,
  REFRESH_TOKEN_DURATION_DAYS
} from '../types';

export interface AuthenticationServiceDependencies {
  actorRepository: ActorRepository;
  sessionRepository: SessionRepository;
  auditService: AuditService;
}

export interface ActorRepository {
  findByUsername(username: string): Promise<Actor | null>;
  findById(id: ActorId): Promise<Actor | null>;
  create(actorData: ActorCreationData & { passwordHash: string }): Promise<Actor>;
  countByRole(role: ActorRole): Promise<number>;
  updateLastLogin(actorId: ActorId, timestamp: Timestamp): Promise<void>;
}

export interface SessionRepository {
  create(sessionInfo: Omit<SessionInfo, 'sessionId'>): Promise<SessionInfo>;
  findByToken(sessionToken: string): Promise<SessionInfo | null>;
  invalidate(sessionId: SessionId): Promise<void>;
  invalidateAllForActor(actorId: ActorId): Promise<void>;
  cleanup(): Promise<void>; // Remove expired sessions
}

export interface AuditService {
  logAuthentication(actorId: ActorId, success: boolean, ipAddress: string, userAgent: string): Promise<void>;
  logActorCreation(createdActorId: ActorId, creatorId: ActorId): Promise<void>;
}

/**
 * Authentication Service
 * 
 * Handles actor authentication, session management, and secure credential validation.
 * Implements requirements 1.1, 1.3, and 1.5 from the specification.
 */
export class AuthenticationService {
  private readonly JWT_SECRET: string;
  private readonly SALT_ROUNDS = 12;

  constructor(private readonly dependencies: AuthenticationServiceDependencies) {
    this.JWT_SECRET = process.env.JWT_SECRET || 'default-secret-change-in-production';
    if (this.JWT_SECRET === 'default-secret-change-in-production') {
      console.warn('WARNING: Using default JWT secret. Set JWT_SECRET environment variable in production.');
    }
  }

  /**
   * Authenticate an actor with username and password
   * 
   * @param credentials - Username and password
   * @param ipAddress - Client IP address for audit logging
   * @param userAgent - Client user agent for audit logging
   * @returns Authentication result with session token if successful
   */
  async authenticate(
    credentials: Credentials,
    ipAddress: string,
    userAgent: string
  ): Promise<AuthResult> {
    try {
      // Find actor by username
      const actor = await this.dependencies.actorRepository.findByUsername(credentials.username);
      
      if (!actor) {
        await this.dependencies.auditService.logAuthentication(
          'unknown' as ActorId,
          false,
          ipAddress,
          userAgent
        );
        return {
          success: false,
          actor: null,
          sessionToken: null,
          refreshToken: null,
          expiresAt: null,
          error: 'Invalid credentials'
        };
      }

      // Check if actor is suspended
      if (!actor.isActive || actor.suspensionRecord?.isActive) {
        await this.dependencies.auditService.logAuthentication(
          actor.id,
          false,
          ipAddress,
          userAgent
        );
        return {
          success: false,
          actor: null,
          sessionToken: null,
          refreshToken: null,
          expiresAt: null,
          error: 'Account is suspended or inactive'
        };
      }

      // Verify password
      const isPasswordValid = await bcrypt.compare(credentials.password, actor.passwordHash);
      
      if (!isPasswordValid) {
        await this.dependencies.auditService.logAuthentication(
          actor.id,
          false,
          ipAddress,
          userAgent
        );
        return {
          success: false,
          actor: null,
          sessionToken: null,
          refreshToken: null,
          expiresAt: null,
          error: 'Invalid credentials'
        };
      }

      // Create session
      const expiresAt = new Date(Date.now() + SESSION_DURATION_HOURS * 60 * 60 * 1000);
      const sessionInfo = await this.dependencies.sessionRepository.create({
        actorId: actor.id,
        createdAt: new Date(),
        expiresAt,
        isValid: true,
        ipAddress,
        userAgent
      });

      // Generate JWT tokens
      const sessionToken = this.generateSessionToken(actor.id, sessionInfo.sessionId);
      const refreshToken = this.generateRefreshToken(actor.id, sessionInfo.sessionId);

      // Update last login timestamp
      await this.dependencies.actorRepository.updateLastLogin(actor.id, new Date());

      // Log successful authentication
      await this.dependencies.auditService.logAuthentication(
        actor.id,
        true,
        ipAddress,
        userAgent
      );

      return {
        success: true,
        actor,
        sessionToken,
        refreshToken,
        expiresAt,
        error: null
      };

    } catch (error) {
      console.error('Authentication error:', error);
      return {
        success: false,
        actor: null,
        sessionToken: null,
        refreshToken: null,
        expiresAt: null,
        error: 'Authentication service error'
      };
    }
  }

  /**
   * Validate a session token and return session information
   * 
   * @param sessionToken - JWT session token
   * @returns Session information if valid, null otherwise
   */
  async validateSession(sessionToken: string): Promise<SessionInfo | null> {
    try {
      // Decode and verify JWT token
      const decoded = jwt.verify(sessionToken, this.JWT_SECRET) as {
        actorId: ActorId;
        sessionId: SessionId;
        type: string;
      };

      if (decoded.type !== 'session') {
        return null;
      }

      // Find session in repository
      const sessionInfo = await this.dependencies.sessionRepository.findByToken(decoded.sessionId);
      
      if (!sessionInfo || !sessionInfo.isValid) {
        return null;
      }

      // Check if session has expired
      if (sessionInfo.expiresAt < new Date()) {
        await this.dependencies.sessionRepository.invalidate(sessionInfo.sessionId);
        return null;
      }

      // Verify actor is still active
      const actor = await this.dependencies.actorRepository.findById(sessionInfo.actorId);
      if (!actor || !actor.isActive || actor.suspensionRecord?.isActive) {
        await this.dependencies.sessionRepository.invalidate(sessionInfo.sessionId);
        return null;
      }

      return sessionInfo;

    } catch (error) {
      console.error('Session validation error:', error);
      return null;
    }
  }

  /**
   * Revoke a session (logout)
   * 
   * @param sessionToken - JWT session token to revoke
   */
  async revokeSession(sessionToken: string): Promise<void> {
    try {
      const decoded = jwt.verify(sessionToken, this.JWT_SECRET) as {
        actorId: ActorId;
        sessionId: SessionId;
        type: string;
      };

      if (decoded.type === 'session') {
        await this.dependencies.sessionRepository.invalidate(decoded.sessionId);
      }
    } catch (error) {
      // Silently fail for invalid tokens during logout
      console.debug('Session revocation error (expected for invalid tokens):', error);
    }
  }

  /**
   * Revoke all sessions for an actor (force logout from all devices)
   * 
   * @param actorId - Actor ID to revoke all sessions for
   */
  async revokeAllSessions(actorId: ActorId): Promise<void> {
    await this.dependencies.sessionRepository.invalidateAllForActor(actorId);
  }

  /**
   * Create a new actor with proper validation
   * 
   * @deprecated Use ActorCreationService.createActor for enhanced functionality
   * @param actorData - Actor creation data
   * @param creatorId - ID of the actor creating this new actor
   * @returns Created actor
   */
  async createActor(actorData: ActorCreationData, creatorId: ActorId): Promise<Actor> {
    // Validate Super_Admin count constraint
    if (actorData.role === ActorRole.SUPER_ADMIN) {
      const currentSuperAdminCount = await this.dependencies.actorRepository.countByRole(ActorRole.SUPER_ADMIN);
      if (currentSuperAdminCount >= MAX_SUPER_ADMIN_COUNT) {
        throw new Error(`Cannot create Super_Admin: maximum count of ${MAX_SUPER_ADMIN_COUNT} reached`);
      }
    }

    // Hash password
    const passwordHash = await this.hashPassword(actorData.password);

    // Create actor
    const actor = await this.dependencies.actorRepository.create({
      ...actorData,
      passwordHash
    });

    // Log actor creation
    await this.dependencies.auditService.logActorCreation(actor.id, creatorId);

    return actor;
  }

  /**
   * Hash a password using bcrypt
   * 
   * @param password - Plain text password
   * @returns Hashed password
   */
  async hashPassword(password: string): Promise<string> {
    return bcrypt.hash(password, this.SALT_ROUNDS);
  }

  /**
   * Verify a password against a hash
   * 
   * @param password - Plain text password
   * @param hash - Hashed password
   * @returns True if password matches hash
   */
  async verifyPassword(password: string, hash: string): Promise<boolean> {
    return bcrypt.compare(password, hash);
  }

  /**
   * Generate a JWT session token
   * 
   * @param actorId - Actor ID
   * @param sessionId - Session ID
   * @returns JWT token
   */
  private generateSessionToken(actorId: ActorId, sessionId: SessionId): string {
    return jwt.sign(
      {
        actorId,
        sessionId,
        type: 'session'
      },
      this.JWT_SECRET,
      {
        expiresIn: `${SESSION_DURATION_HOURS}h`,
        issuer: 'church-management-system',
        audience: 'church-management-client'
      }
    );
  }

  /**
   * Generate a JWT refresh token
   * 
   * @param actorId - Actor ID
   * @param sessionId - Session ID
   * @returns JWT refresh token
   */
  private generateRefreshToken(actorId: ActorId, sessionId: SessionId): string {
    return jwt.sign(
      {
        actorId,
        sessionId,
        type: 'refresh'
      },
      this.JWT_SECRET,
      {
        expiresIn: `${REFRESH_TOKEN_DURATION_DAYS}d`,
        issuer: 'church-management-system',
        audience: 'church-management-client'
      }
    );
  }

  /**
   * Clean up expired sessions
   * Should be called periodically by a background job
   */
  async cleanupExpiredSessions(): Promise<void> {
    await this.dependencies.sessionRepository.cleanup();
  }
}