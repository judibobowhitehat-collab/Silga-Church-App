import { Pool } from 'pg';
import { ActorCreationService, ActorCreationRequest } from '../ActorCreationService';
import { ActorRepository } from '../../repositories/ActorRepository';
import { AuditService } from '../AuditService';
import { AuthenticationService } from '../AuthenticationService';
import { SessionRepository } from '../../repositories/SessionRepository';
import {
  ActorRole,
  LeadershipType,
  BranchId,
  DepartmentId,
  MAX_SUPER_ADMIN_COUNT
} from '../../types';

// Test database configuration
const testDbConfig = {
  host: process.env.TEST_DB_HOST || 'localhost',
  port: parseInt(process.env.TEST_DB_PORT || '5432', 10),
  database: process.env.TEST_DB_NAME || 'church_management_test',
  user: process.env.TEST_DB_USER || 'postgres',
  password: process.env.TEST_DB_PASSWORD || 'password'
};

describe('ActorCreationService Integration Tests', () => {
  let db: Pool;
  let actorCreationService: ActorCreationService;
  let actorRepository: ActorRepository;
  let auditService: AuditService;
  let authenticationService: AuthenticationService;

  beforeAll(async () => {
    // Set up test database connection
    db = new Pool(testDbConfig);
    
    // Initialize repositories and services
    actorRepository = new ActorRepository(db);
    auditService = new AuditService(db);
    
    const sessionRepository = new SessionRepository(db);
    authenticationService = new AuthenticationService({
      actorRepository,
      sessionRepository,
      auditService
    });
    
    actorCreationService = new ActorCreationService({
      actorRepository,
      auditService,
      authenticationService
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
      
      CREATE TYPE IF NOT EXISTS leadership_type AS ENUM (
        'branch', 'department', 'section', 'homecell'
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
        leadership_type leadership_type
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
      DROP TYPE IF EXISTS actor_role, leadership_type, audit_action CASCADE;
    `);
  }

  describe('Complete Actor Creation Workflow', () => {
    it('should create a complete hierarchy of actors', async () => {
      // Step 1: Create first Super_Admin (bootstrap)
      const superAdminRequest: ActorCreationRequest = {
        username: 'superadmin1',
        email: 'superadmin1@church.com',
        password: 'SuperSecure123!',
        role: ActorRole.SUPER_ADMIN
      };

      // For the first Super_Admin, we'll use the authentication service directly
      const firstSuperAdmin = await authenticationService.createActor({
        username: superAdminRequest.username,
        email: superAdminRequest.email,
        password: superAdminRequest.password,
        role: superAdminRequest.role
      }, 'self' as any);

      expect(firstSuperAdmin.role).toBe(ActorRole.SUPER_ADMIN);

      // Step 2: Create an Admin using ActorCreationService
      const adminRequest: ActorCreationRequest = {
        username: 'admin1',
        email: 'admin1@church.com',
        password: 'AdminSecure123!',
        role: ActorRole.ADMIN,
        assignedBranches: ['branch-1' as BranchId, 'branch-2' as BranchId]
      };

      const adminResult = await actorCreationService.createActor(adminRequest, firstSuperAdmin.id);

      expect(adminResult.success).toBe(true);
      expect(adminResult.actor?.role).toBe(ActorRole.ADMIN);
      expect(adminResult.actor?.assignedBranches).toEqual(['branch-1', 'branch-2']);

      // Step 3: Create a Department Leader using the Admin
      const leaderRequest: ActorCreationRequest = {
        username: 'leader1',
        email: 'leader1@church.com',
        password: 'LeaderSecure123!',
        role: ActorRole.LEADER,
        leadershipType: LeadershipType.DEPARTMENT,
        assignedDepartments: ['dept-1' as DepartmentId]
      };

      const leaderResult = await actorCreationService.createActor(leaderRequest, adminResult.actor!.id);

      expect(leaderResult.success).toBe(true);
      expect(leaderResult.actor?.role).toBe(ActorRole.LEADER);
      expect(leaderResult.actor?.leadershipType).toBe(LeadershipType.DEPARTMENT);
      expect(leaderResult.actor?.assignedDepartments).toEqual(['dept-1']);

      // Step 4: Create an Usher using the Leader
      const usherRequest: ActorCreationRequest = {
        username: 'usher1',
        email: 'usher1@church.com',
        password: 'UsherSecure123!',
        role: ActorRole.USHER
      };

      const usherResult = await actorCreationService.createActor(usherRequest, leaderResult.actor!.id);

      expect(usherResult.success).toBe(true);
      expect(usherResult.actor?.role).toBe(ActorRole.USHER);

      // Step 5: Create a Member using the Leader
      const memberRequest: ActorCreationRequest = {
        username: 'member1',
        email: 'member1@church.com',
        password: 'MemberSecure123!',
        role: ActorRole.MEMBER
      };

      const memberResult = await actorCreationService.createActor(memberRequest, leaderResult.actor!.id);

      expect(memberResult.success).toBe(true);
      expect(memberResult.actor?.role).toBe(ActorRole.MEMBER);

      // Step 6: Verify audit trail
      const auditEntries = await auditService.getRecentEntries(20);
      
      // Should have creation and role assignment entries for each actor
      const creationEntries = auditEntries.filter(entry => entry.action === 'create');
      const roleAssignmentEntries = auditEntries.filter(entry => entry.action === 'assign_role');
      
      expect(creationEntries.length).toBeGreaterThanOrEqual(4); // Admin, Leader, Usher, Member
      expect(roleAssignmentEntries.length).toBeGreaterThanOrEqual(4);

      // Step 7: Verify role counts
      const superAdminCount = await actorRepository.countByRole(ActorRole.SUPER_ADMIN);
      const adminCount = await actorRepository.countByRole(ActorRole.ADMIN);
      const leaderCount = await actorRepository.countByRole(ActorRole.LEADER);
      const usherCount = await actorRepository.countByRole(ActorRole.USHER);
      const memberCount = await actorRepository.countByRole(ActorRole.MEMBER);

      expect(superAdminCount).toBe(1);
      expect(adminCount).toBe(1);
      expect(leaderCount).toBe(1);
      expect(usherCount).toBe(1);
      expect(memberCount).toBe(1);
    });

    it('should enforce Super_Admin count constraint', async () => {
      // Create 3 Super_Admins using the authentication service (bootstrap)
      const superAdmins = [];
      for (let i = 1; i <= 3; i++) {
        const superAdmin = await authenticationService.createActor({
          username: `superadmin${i}`,
          email: `superadmin${i}@church.com`,
          password: 'SuperSecure123!',
          role: ActorRole.SUPER_ADMIN
        }, 'self' as any);
        superAdmins.push(superAdmin);
      }

      // Verify we have 3 Super_Admins
      const count = await actorCreationService.getCurrentSuperAdminCount();
      expect(count).toBe(3);

      // Attempt to create a 4th Super_Admin should fail
      const fourthSuperAdminRequest: ActorCreationRequest = {
        username: 'superadmin4',
        email: 'superadmin4@church.com',
        password: 'SuperSecure123!',
        role: ActorRole.SUPER_ADMIN
      };

      const result = await actorCreationService.createActor(fourthSuperAdminRequest, superAdmins[0].id);

      expect(result.success).toBe(false);
      expect(result.error).toContain(`Cannot create Super_Admin: maximum count of ${MAX_SUPER_ADMIN_COUNT} reached`);

      // Verify count is still 3
      const finalCount = await actorCreationService.getCurrentSuperAdminCount();
      expect(finalCount).toBe(3);
    });

    it('should validate hierarchical authority correctly', async () => {
      // Create a Super_Admin
      const superAdmin = await authenticationService.createActor({
        username: 'superadmin',
        email: 'superadmin@church.com',
        password: 'SuperSecure123!',
        role: ActorRole.SUPER_ADMIN
      }, 'self' as any);

      // Create an Admin
      const adminResult = await actorCreationService.createActor({
        username: 'admin',
        email: 'admin@church.com',
        password: 'AdminSecure123!',
        role: ActorRole.ADMIN,
        assignedBranches: ['branch-1' as BranchId]
      }, superAdmin.id);

      expect(adminResult.success).toBe(true);

      // Create a Member
      const memberResult = await actorCreationService.createActor({
        username: 'member',
        email: 'member@church.com',
        password: 'MemberSecure123!',
        role: ActorRole.MEMBER
      }, adminResult.actor!.id);

      expect(memberResult.success).toBe(true);

      // Try to have the Member create an Admin (should fail)
      const invalidResult = await actorCreationService.createActor({
        username: 'invalidadmin',
        email: 'invalidadmin@church.com',
        password: 'Password123!',
        role: ActorRole.ADMIN,
        assignedBranches: ['branch-1' as BranchId]
      }, memberResult.actor!.id);

      expect(invalidResult.success).toBe(false);
      expect(invalidResult.error).toContain('Insufficient authority');
    });

    it('should validate role-specific assignments', async () => {
      // Create a Super_Admin
      const superAdmin = await authenticationService.createActor({
        username: 'superadmin',
        email: 'superadmin@church.com',
        password: 'SuperSecure123!',
        role: ActorRole.SUPER_ADMIN
      }, 'self' as any);

      // Test Admin without branch assignment (should fail)
      const invalidAdminResult = await actorCreationService.createActor({
        username: 'invalidadmin',
        email: 'invalidadmin@church.com',
        password: 'Password123!',
        role: ActorRole.ADMIN
        // Missing assignedBranches
      }, superAdmin.id);

      expect(invalidAdminResult.success).toBe(false);
      expect(invalidAdminResult.error).toBe('Admin role requires at least one branch assignment');

      // Test Leader without leadership type (should fail)
      const invalidLeaderResult = await actorCreationService.createActor({
        username: 'invalidleader',
        email: 'invalidleader@church.com',
        password: 'Password123!',
        role: ActorRole.LEADER
        // Missing leadershipType
      }, superAdmin.id);

      expect(invalidLeaderResult.success).toBe(false);
      expect(invalidLeaderResult.error).toBe('Leader role requires leadership type specification');

      // Test valid Admin with branch assignment (should succeed)
      const validAdminResult = await actorCreationService.createActor({
        username: 'validadmin',
        email: 'validadmin@church.com',
        password: 'Password123!',
        role: ActorRole.ADMIN,
        assignedBranches: ['branch-1' as BranchId]
      }, superAdmin.id);

      expect(validAdminResult.success).toBe(true);

      // Test valid Department Leader (should succeed)
      const validLeaderResult = await actorCreationService.createActor({
        username: 'validleader',
        email: 'validleader@church.com',
        password: 'Password123!',
        role: ActorRole.LEADER,
        leadershipType: LeadershipType.DEPARTMENT,
        assignedDepartments: ['dept-1' as DepartmentId]
      }, validAdminResult.actor!.id);

      expect(validLeaderResult.success).toBe(true);
    });

    it('should handle password hashing correctly', async () => {
      // Create a Super_Admin
      const superAdmin = await authenticationService.createActor({
        username: 'superadmin',
        email: 'superadmin@church.com',
        password: 'SuperSecure123!',
        role: ActorRole.SUPER_ADMIN
      }, 'self' as any);

      // Create a member with a specific password
      const memberRequest: ActorCreationRequest = {
        username: 'testmember',
        email: 'testmember@church.com',
        password: 'TestPassword123!',
        role: ActorRole.MEMBER
      };

      const result = await actorCreationService.createActor(memberRequest, superAdmin.id);

      expect(result.success).toBe(true);
      expect(result.actor?.passwordHash).toBeTruthy();
      expect(result.actor?.passwordHash).not.toBe(memberRequest.password);
      expect(result.actor?.passwordHash.startsWith('$2b$')).toBe(true); // bcrypt format

      // Verify password can be validated
      const isValid = await authenticationService.verifyPassword(
        memberRequest.password,
        result.actor!.passwordHash
      );
      expect(isValid).toBe(true);

      // Verify wrong password fails
      const isInvalid = await authenticationService.verifyPassword(
        'WrongPassword123!',
        result.actor!.passwordHash
      );
      expect(isInvalid).toBe(false);
    });
  });

  describe('Utility Methods Integration', () => {
    it('should provide accurate role assignment capabilities', async () => {
      // Create a Super_Admin
      const superAdmin = await authenticationService.createActor({
        username: 'superadmin',
        email: 'superadmin@church.com',
        password: 'SuperSecure123!',
        role: ActorRole.SUPER_ADMIN
      }, 'self' as any);

      // Test Super_Admin capabilities
      const superAdminRoles = actorCreationService.getAssignableRoles(ActorRole.SUPER_ADMIN);
      expect(superAdminRoles).toContain(ActorRole.ADMIN);
      expect(superAdminRoles).toContain(ActorRole.LEADER);
      expect(superAdminRoles).toContain(ActorRole.USHER);
      expect(superAdminRoles).toContain(ActorRole.MEMBER);
      expect(superAdminRoles).not.toContain(ActorRole.SYSTEM);

      // Create an Admin and test their capabilities
      const adminResult = await actorCreationService.createActor({
        username: 'admin',
        email: 'admin@church.com',
        password: 'AdminSecure123!',
        role: ActorRole.ADMIN,
        assignedBranches: ['branch-1' as BranchId]
      }, superAdmin.id);

      const adminRoles = actorCreationService.getAssignableRoles(ActorRole.ADMIN);
      expect(adminRoles).toContain(ActorRole.LEADER);
      expect(adminRoles).toContain(ActorRole.USHER);
      expect(adminRoles).toContain(ActorRole.MEMBER);
      expect(adminRoles).not.toContain(ActorRole.SUPER_ADMIN);
      expect(adminRoles).not.toContain(ActorRole.ADMIN);

      // Test individual role assignment checks
      expect(actorCreationService.canAssignRole(ActorRole.SUPER_ADMIN, ActorRole.ADMIN)).toBe(true);
      expect(actorCreationService.canAssignRole(ActorRole.ADMIN, ActorRole.LEADER)).toBe(true);
      expect(actorCreationService.canAssignRole(ActorRole.LEADER, ActorRole.ADMIN)).toBe(false);
      expect(actorCreationService.canAssignRole(ActorRole.MEMBER, ActorRole.USHER)).toBe(false);
    });
  });
});