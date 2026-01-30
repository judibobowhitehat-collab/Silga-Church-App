import { Pool } from 'pg';
import { AuthenticationService } from '../AuthenticationService';
import { ActorRepository } from '../../repositories/ActorRepository';
import { SessionRepository } from '../../repositories/SessionRepository';
import { AuditService } from '../AuditService';
import {
  ActorRole,
  ActorCreationData,
  Credentials
} from '../../types';

// Test database configuration
const testDbConfig = {
  host: process.env.TEST_DB_HOST || 'localhost',
  port: parseInt(process.env.TEST_DB_PORT || '5432', 10),
  database: process.env.TEST_DB_NAME || 'church_management_test',
  user: process.env.TEST_DB_USER || 'postgres',
  password: process.env.TEST_DB_PASSWORD || 'password'
};

describe('AuthenticationService Integration Tests', () => {
  let db: Pool;
  let authService: AuthenticationService;
  let actorRepository: ActorRepository;
  let sessionRepository: SessionRepository;
  let auditService: AuditService;

  beforeAll(async () => {
    // Set up test database connection
    db = new Pool(testDbConfig);
    
    // Initialize repositories and services
    actorRepository = new ActorRepository(db);
    sessionRepository = new SessionRepository(db);
    auditService = new AuditService(db);
    
    authService = new AuthenticationService({
      actorRepository,
      sessionRepository,
      auditService
    });

    // Set JWT secret for testing
    process.env.JWT_SECRET = 'test-integration-secret';

    // Initialize test database schema
    await initializeTestSchema();
  });

  afterAll(async () => {
    // Clean up test database
    await cleanupTestDatabase();
    await db.end();
  });

  beforeEach(async () => {
    // Clean up data before each test
    await db.query('TRUNCATE TABLE audit_log, sessions, data_ownership, suspension_records, actors RESTART IDENTITY CASCADE');
  });

  async function initializeTestSchema(): Promise<void> {
    // Create necessary tables for testing
    await db.query(`
      CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
      
      CREATE TYPE IF NOT EXISTS actor_role AS ENUM (
        'super_admin', 'admin', 'leader', 'usher', 'member', 'system'
      );
      
      CREATE TYPE IF NOT EXISTS audit_action AS ENUM (
        'create', 'update', 'delete', 'access', 'login', 'logout', 'suspend', 'restore', 'assign_role', 'transfer_ownership'
      );

      CREATE TABLE IF NOT EXISTS actors (
        id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        username VARCHAR(255) UNIQUE NOT NULL,
        email VARCHAR(320) UNIQUE NOT NULL,
        role actor_role NOT NULL,
        created_by UUID,
        created_at TIMESTAMP DEFAULT NOW(),
        last_login TIMESTAMP,
        is_active BOOLEAN DEFAULT TRUE,
        password_hash VARCHAR(255) NOT NULL,
        assigned_branches UUID[] DEFAULT '{}',
        assigned_departments UUID[] DEFAULT '{}',
        leadership_type VARCHAR(50)
      );

      CREATE TABLE IF NOT EXISTS sessions (
        id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        actor_id UUID NOT NULL REFERENCES actors(id) ON DELETE CASCADE,
        created_at TIMESTAMP DEFAULT NOW(),
        expires_at TIMESTAMP NOT NULL,
        is_valid BOOLEAN DEFAULT TRUE,
        ip_address INET,
        user_agent TEXT
      );

      CREATE TABLE IF NOT EXISTS audit_log (
        id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        entity_id UUID NOT NULL,
        entity_type VARCHAR(100) NOT NULL,
        actor_id UUID NOT NULL,
        action audit_action NOT NULL,
        timestamp TIMESTAMP DEFAULT NOW(),
        old_value JSONB,
        new_value JSONB,
        ip_address INET,
        user_agent TEXT,
        is_system_generated BOOLEAN DEFAULT FALSE
      );

      CREATE TABLE IF NOT EXISTS suspension_records (
        id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        suspended_actor UUID NOT NULL REFERENCES actors(id) ON DELETE CASCADE,
        suspended_by UUID NOT NULL REFERENCES actors(id),
        reason TEXT NOT NULL,
        suspended_at TIMESTAMP DEFAULT NOW(),
        lifted_at TIMESTAMP,
        lifted_by UUID REFERENCES actors(id),
        is_active BOOLEAN DEFAULT TRUE,
        notes TEXT
      );

      CREATE TABLE IF NOT EXISTS data_ownership (
        entity_id UUID NOT NULL,
        entity_type VARCHAR(100) NOT NULL,
        owner_id UUID NOT NULL REFERENCES actors(id),
        created_at TIMESTAMP DEFAULT NOW(),
        transferred_from UUID REFERENCES actors(id),
        transferred_at TIMESTAMP,
        PRIMARY KEY (entity_id, entity_type)
      );
    `);
  }

  async function cleanupTestDatabase(): Promise<void> {
    await db.query(`
      DROP TABLE IF EXISTS data_ownership, suspension_records, audit_log, sessions, actors CASCADE;
      DROP TYPE IF EXISTS actor_role, audit_action CASCADE;
    `);
  }

  describe('Full Authentication Flow', () => {
    it('should create actor, authenticate, and manage sessions', async () => {
      // Step 1: Create a Super_Admin actor (first actor)
      const superAdminData: ActorCreationData = {
        username: 'superadmin',
        email: 'superadmin@church.com',
        password: 'SecurePassword123!',
        role: ActorRole.SUPER_ADMIN
      };

      const superAdmin = await authService.createActor(superAdminData, 'self' as any);
      
      expect(superAdmin).toBeDefined();
      expect(superAdmin.username).toBe('superadmin');
      expect(superAdmin.role).toBe(ActorRole.SUPER_ADMIN);
      expect(superAdmin.isActive).toBe(true);

      // Step 2: Authenticate the Super_Admin
      const credentials: Credentials = {
        username: 'superadmin',
        password: 'SecurePassword123!'
      };

      const authResult = await authService.authenticate(
        credentials,
        '192.168.1.100',
        'Mozilla/5.0 Test Browser'
      );

      expect(authResult.success).toBe(true);
      expect(authResult.actor?.id).toBe(superAdmin.id);
      expect(authResult.sessionToken).toBeTruthy();
      expect(authResult.refreshToken).toBeTruthy();
      expect(authResult.expiresAt).toBeTruthy();

      // Step 3: Validate the session
      const sessionInfo = await authService.validateSession(authResult.sessionToken!);
      
      expect(sessionInfo).toBeDefined();
      expect(sessionInfo?.actorId).toBe(superAdmin.id);
      expect(sessionInfo?.isValid).toBe(true);

      // Step 4: Create a regular member
      const memberData: ActorCreationData = {
        username: 'member1',
        email: 'member1@church.com',
        password: 'MemberPassword123!',
        role: ActorRole.MEMBER
      };

      const member = await authService.createActor(memberData, superAdmin.id);
      
      expect(member.username).toBe('member1');
      expect(member.role).toBe(ActorRole.MEMBER);

      // Step 5: Authenticate the member
      const memberCredentials: Credentials = {
        username: 'member1',
        password: 'MemberPassword123!'
      };

      const memberAuthResult = await authService.authenticate(
        memberCredentials,
        '192.168.1.101',
        'Mobile App v1.0'
      );

      expect(memberAuthResult.success).toBe(true);
      expect(memberAuthResult.actor?.id).toBe(member.id);

      // Step 6: Revoke the member's session
      await authService.revokeSession(memberAuthResult.sessionToken!);

      // Step 7: Validate that the session is now invalid
      const invalidatedSession = await authService.validateSession(memberAuthResult.sessionToken!);
      expect(invalidatedSession).toBeNull();

      // Step 8: Verify audit logs were created
      const auditEntries = await auditService.getRecentEntries(10);
      expect(auditEntries.length).toBeGreaterThan(0);
      
      // Should have authentication logs
      const authLogs = auditEntries.filter(entry => 
        entry.action === 'login' || entry.entityType === 'authentication'
      );
      expect(authLogs.length).toBeGreaterThanOrEqual(2); // At least 2 successful logins
    });

    it('should enforce Super_Admin count constraint', async () => {
      // Create 3 Super_Admins
      for (let i = 1; i <= 3; i++) {
        const superAdminData: ActorCreationData = {
          username: `superadmin${i}`,
          email: `superadmin${i}@church.com`,
          password: 'SecurePassword123!',
          role: ActorRole.SUPER_ADMIN
        };

        const superAdmin = await authService.createActor(superAdminData, 'self' as any);
        expect(superAdmin.role).toBe(ActorRole.SUPER_ADMIN);
      }

      // Attempt to create a 4th Super_Admin should fail
      const fourthSuperAdminData: ActorCreationData = {
        username: 'superadmin4',
        email: 'superadmin4@church.com',
        password: 'SecurePassword123!',
        role: ActorRole.SUPER_ADMIN
      };

      await expect(
        authService.createActor(fourthSuperAdminData, 'self' as any)
      ).rejects.toThrow('Cannot create Super_Admin: maximum count of 3 reached');

      // Verify only 3 Super_Admins exist
      const superAdminCount = await actorRepository.countByRole(ActorRole.SUPER_ADMIN);
      expect(superAdminCount).toBe(3);
    });

    it('should handle password verification correctly', async () => {
      // Create an actor
      const actorData: ActorCreationData = {
        username: 'testuser',
        email: 'testuser@church.com',
        password: 'CorrectPassword123!',
        role: ActorRole.MEMBER
      };

      await authService.createActor(actorData, 'creator' as any);

      // Test correct password
      const correctCredentials: Credentials = {
        username: 'testuser',
        password: 'CorrectPassword123!'
      };

      const successResult = await authService.authenticate(
        correctCredentials,
        '127.0.0.1',
        'test-agent'
      );

      expect(successResult.success).toBe(true);

      // Test incorrect password
      const incorrectCredentials: Credentials = {
        username: 'testuser',
        password: 'WrongPassword123!'
      };

      const failResult = await authService.authenticate(
        incorrectCredentials,
        '127.0.0.1',
        'test-agent'
      );

      expect(failResult.success).toBe(false);
      expect(failResult.error).toBe('Invalid credentials');
    });

    it('should handle session expiry correctly', async () => {
      // Create an actor
      const actorData: ActorCreationData = {
        username: 'sessiontest',
        email: 'sessiontest@church.com',
        password: 'Password123!',
        role: ActorRole.MEMBER
      };

      const actor = await authService.createActor(actorData, 'creator' as any);

      // Create a session that expires immediately
      const expiredSession = await sessionRepository.create({
        actorId: actor.id,
        createdAt: new Date(),
        expiresAt: new Date(Date.now() - 1000), // 1 second ago
        isValid: true,
        ipAddress: '127.0.0.1',
        userAgent: 'test-agent'
      });

      // Create a JWT token for the expired session
      const jwt = require('jsonwebtoken');
      const token = jwt.sign(
        {
          actorId: actor.id,
          sessionId: expiredSession.sessionId,
          type: 'session'
        },
        'test-integration-secret',
        { expiresIn: '24h' }
      );

      // Validate session should return null and invalidate the session
      const result = await authService.validateSession(token);
      expect(result).toBeNull();

      // Verify session was invalidated in database
      const sessionFromDb = await sessionRepository.findByToken(expiredSession.sessionId);
      expect(sessionFromDb?.isValid).toBe(false);
    });

    it('should clean up expired sessions', async () => {
      // Create an actor
      const actorData: ActorCreationData = {
        username: 'cleanuptest',
        email: 'cleanuptest@church.com',
        password: 'Password123!',
        role: ActorRole.MEMBER
      };

      const actor = await authService.createActor(actorData, 'creator' as any);

      // Create multiple expired sessions
      for (let i = 0; i < 3; i++) {
        await sessionRepository.create({
          actorId: actor.id,
          createdAt: new Date(),
          expiresAt: new Date(Date.now() - 1000), // Expired
          isValid: true,
          ipAddress: '127.0.0.1',
          userAgent: 'test-agent'
        });
      }

      // Create one valid session
      await sessionRepository.create({
        actorId: actor.id,
        createdAt: new Date(),
        expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000), // Valid for 24 hours
        isValid: true,
        ipAddress: '127.0.0.1',
        userAgent: 'test-agent'
      });

      // Clean up expired sessions
      await authService.cleanupExpiredSessions();

      // Verify only valid sessions remain
      const activeSessions = await sessionRepository.findActiveSessionsForActor(actor.id);
      expect(activeSessions.length).toBe(1);
    });
  });
});