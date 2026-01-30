import { ActorCreationService, ActorCreationRequest } from '../ActorCreationService';
import {
  Actor,
  ActorRole,
  LeadershipType,
  ActorId,
  BranchId,
  DepartmentId,
  MAX_SUPER_ADMIN_COUNT
} from '../../types';

// Mock dependencies
const mockActorRepository = {
  findById: jest.fn(),
  create: jest.fn(),
  countByRole: jest.fn(),
  findByRole: jest.fn()
};

const mockAuditService = {
  logActorCreation: jest.fn(),
  logRoleAssignment: jest.fn()
};

const mockAuthenticationService = {
  hashPassword: jest.fn()
};

describe('ActorCreationService', () => {
  let actorCreationService: ActorCreationService;
  let mockCreator: Actor;
  let mockSuperAdmin: Actor;
  let mockAdmin: Actor;
  let mockLeader: Actor;

  beforeEach(() => {
    // Reset all mocks
    jest.clearAllMocks();

    actorCreationService = new ActorCreationService({
      actorRepository: mockActorRepository,
      auditService: mockAuditService,
      authenticationService: mockAuthenticationService
    });

    // Mock creator actors
    mockSuperAdmin = {
      id: 'super-admin-123' as ActorId,
      username: 'superadmin',
      email: 'superadmin@church.com',
      role: ActorRole.SUPER_ADMIN,
      createdBy: 'system' as ActorId,
      createdAt: new Date('2024-01-01'),
      lastLogin: null,
      isActive: true,
      passwordHash: '$2b$12$hashedpassword',
      suspensionRecord: null,
      assignedBranches: [],
      assignedDepartments: [],
      leadershipType: null
    };

    mockAdmin = {
      id: 'admin-123' as ActorId,
      username: 'admin',
      email: 'admin@church.com',
      role: ActorRole.ADMIN,
      createdBy: mockSuperAdmin.id,
      createdAt: new Date('2024-01-01'),
      lastLogin: null,
      isActive: true,
      passwordHash: '$2b$12$hashedpassword',
      suspensionRecord: null,
      assignedBranches: ['branch-1' as BranchId],
      assignedDepartments: [],
      leadershipType: null
    };

    mockLeader = {
      id: 'leader-123' as ActorId,
      username: 'leader',
      email: 'leader@church.com',
      role: ActorRole.LEADER,
      createdBy: mockAdmin.id,
      createdAt: new Date('2024-01-01'),
      lastLogin: null,
      isActive: true,
      passwordHash: '$2b$12$hashedpassword',
      suspensionRecord: null,
      assignedBranches: [],
      assignedDepartments: ['dept-1' as DepartmentId],
      leadershipType: LeadershipType.DEPARTMENT
    };

    mockCreator = mockSuperAdmin; // Default creator
  });

  describe('createActor', () => {
    const baseRequest: ActorCreationRequest = {
      username: 'newuser',
      email: 'newuser@church.com',
      password: 'SecurePassword123!',
      role: ActorRole.MEMBER
    };

    beforeEach(() => {
      mockActorRepository.findById.mockResolvedValue(mockCreator);
      mockActorRepository.countByRole.mockResolvedValue(0);
      mockAuthenticationService.hashPassword.mockResolvedValue('$2b$12$hashedpassword');
      mockActorRepository.create.mockResolvedValue({
        id: 'new-actor-123' as ActorId,
        ...baseRequest,
        createdBy: mockCreator.id,
        createdAt: new Date(),
        lastLogin: null,
        isActive: true,
        passwordHash: '$2b$12$hashedpassword',
        suspensionRecord: null,
        assignedBranches: [],
        assignedDepartments: [],
        leadershipType: null
      });
    });

    it('should successfully create a member actor', async () => {
      const result = await actorCreationService.createActor(baseRequest, mockCreator.id);

      expect(result.success).toBe(true);
      expect(result.actor).toBeDefined();
      expect(result.error).toBeNull();

      expect(mockActorRepository.create).toHaveBeenCalledWith({
        username: baseRequest.username,
        email: baseRequest.email,
        password: baseRequest.password,
        passwordHash: '$2b$12$hashedpassword',
        role: baseRequest.role,
        assignedBranches: [],
        assignedDepartments: [],
        leadershipType: null
      });

      expect(mockAuditService.logActorCreation).toHaveBeenCalled();
      expect(mockAuditService.logRoleAssignment).toHaveBeenCalled();
    });

    it('should fail if creator is not found', async () => {
      mockActorRepository.findById.mockResolvedValue(null);

      const result = await actorCreationService.createActor(baseRequest, 'nonexistent' as ActorId);

      expect(result.success).toBe(false);
      expect(result.error).toBe('Creator not found');
      expect(mockActorRepository.create).not.toHaveBeenCalled();
    });

    it('should fail if creator is suspended', async () => {
      const suspendedCreator = {
        ...mockCreator,
        suspensionRecord: {
          id: 'suspension-123',
          suspendedActor: mockCreator.id,
          suspendedBy: 'admin-123' as ActorId,
          reason: 'Test suspension',
          suspendedAt: new Date(),
          liftedAt: null,
          liftedBy: null,
          isActive: true,
          notes: null
        }
      };

      mockActorRepository.findById.mockResolvedValue(suspendedCreator);

      const result = await actorCreationService.createActor(baseRequest, mockCreator.id);

      expect(result.success).toBe(false);
      expect(result.error).toBe('Creator account is suspended or inactive');
    });

    it('should fail if creator is inactive', async () => {
      const inactiveCreator = { ...mockCreator, isActive: false };
      mockActorRepository.findById.mockResolvedValue(inactiveCreator);

      const result = await actorCreationService.createActor(baseRequest, mockCreator.id);

      expect(result.success).toBe(false);
      expect(result.error).toBe('Creator account is suspended or inactive');
    });
  });

  describe('Super_Admin count validation', () => {
    const superAdminRequest: ActorCreationRequest = {
      username: 'newsuperadmin',
      email: 'newsuperadmin@church.com',
      password: 'SecurePassword123!',
      role: ActorRole.SUPER_ADMIN
    };

    beforeEach(() => {
      mockActorRepository.findById.mockResolvedValue(mockSuperAdmin);
      mockAuthenticationService.hashPassword.mockResolvedValue('$2b$12$hashedpassword');
    });

    it('should allow creating Super_Admin when under limit', async () => {
      mockActorRepository.countByRole.mockResolvedValue(2); // Under limit of 3
      mockActorRepository.create.mockResolvedValue({
        id: 'new-super-admin-123' as ActorId,
        ...superAdminRequest,
        createdBy: mockSuperAdmin.id,
        createdAt: new Date(),
        lastLogin: null,
        isActive: true,
        passwordHash: '$2b$12$hashedpassword',
        suspensionRecord: null,
        assignedBranches: [],
        assignedDepartments: [],
        leadershipType: null
      });

      const result = await actorCreationService.createActor(superAdminRequest, mockSuperAdmin.id);

      expect(result.success).toBe(true);
      expect(mockActorRepository.countByRole).toHaveBeenCalledWith(ActorRole.SUPER_ADMIN);
    });

    it('should prevent creating Super_Admin when at limit', async () => {
      mockActorRepository.countByRole.mockResolvedValue(MAX_SUPER_ADMIN_COUNT);

      const result = await actorCreationService.createActor(superAdminRequest, mockSuperAdmin.id);

      expect(result.success).toBe(false);
      expect(result.error).toContain('Cannot create Super_Admin: maximum count of 3 reached');
      expect(mockActorRepository.create).not.toHaveBeenCalled();
    });
  });

  describe('Role assignment authority validation', () => {
    beforeEach(() => {
      mockActorRepository.countByRole.mockResolvedValue(0);
      mockAuthenticationService.hashPassword.mockResolvedValue('$2b$12$hashedpassword');
    });

    it('should allow Super_Admin to create any role except System', async () => {
      mockActorRepository.findById.mockResolvedValue(mockSuperAdmin);

      const roles = [ActorRole.ADMIN, ActorRole.LEADER, ActorRole.USHER, ActorRole.MEMBER];

      for (const role of roles) {
        const request: ActorCreationRequest = {
          username: `user-${role}`,
          email: `user-${role}@church.com`,
          password: 'Password123!',
          role,
          assignedBranches: role === ActorRole.ADMIN ? ['branch-1' as BranchId] : undefined,
          leadershipType: role === ActorRole.LEADER ? LeadershipType.DEPARTMENT : undefined,
          assignedDepartments: role === ActorRole.LEADER ? ['dept-1' as DepartmentId] : undefined
        };

        mockActorRepository.create.mockResolvedValue({
          id: `new-${role}-123` as ActorId,
          ...request,
          createdBy: mockSuperAdmin.id,
          createdAt: new Date(),
          lastLogin: null,
          isActive: true,
          passwordHash: '$2b$12$hashedpassword',
          suspensionRecord: null,
          assignedBranches: request.assignedBranches || [],
          assignedDepartments: request.assignedDepartments || [],
          leadershipType: request.leadershipType || null
        });

        const result = await actorCreationService.createActor(request, mockSuperAdmin.id);
        expect(result.success).toBe(true);
      }
    });

    it('should prevent Super_Admin from creating System role', async () => {
      mockActorRepository.findById.mockResolvedValue(mockSuperAdmin);

      const request: ActorCreationRequest = {
        username: 'systemuser',
        email: 'system@church.com',
        password: 'Password123!',
        role: ActorRole.SYSTEM
      };

      const result = await actorCreationService.createActor(request, mockSuperAdmin.id);

      expect(result.success).toBe(false);
      expect(result.error).toContain('Insufficient authority');
    });

    it('should allow Admin to create Leader, Usher, and Member', async () => {
      mockActorRepository.findById.mockResolvedValue(mockAdmin);

      const allowedRoles = [ActorRole.LEADER, ActorRole.USHER, ActorRole.MEMBER];

      for (const role of allowedRoles) {
        const request: ActorCreationRequest = {
          username: `user-${role}`,
          email: `user-${role}@church.com`,
          password: 'Password123!',
          role,
          leadershipType: role === ActorRole.LEADER ? LeadershipType.DEPARTMENT : undefined,
          assignedDepartments: role === ActorRole.LEADER ? ['dept-1' as DepartmentId] : undefined
        };

        mockActorRepository.create.mockResolvedValue({
          id: `new-${role}-123` as ActorId,
          ...request,
          createdBy: mockAdmin.id,
          createdAt: new Date(),
          lastLogin: null,
          isActive: true,
          passwordHash: '$2b$12$hashedpassword',
          suspensionRecord: null,
          assignedBranches: [],
          assignedDepartments: request.assignedDepartments || [],
          leadershipType: request.leadershipType || null
        });

        const result = await actorCreationService.createActor(request, mockAdmin.id);
        expect(result.success).toBe(true);
      }
    });

    it('should prevent Admin from creating Super_Admin or Admin', async () => {
      mockActorRepository.findById.mockResolvedValue(mockAdmin);

      const forbiddenRoles = [ActorRole.SUPER_ADMIN, ActorRole.ADMIN];

      for (const role of forbiddenRoles) {
        const request: ActorCreationRequest = {
          username: `user-${role}`,
          email: `user-${role}@church.com`,
          password: 'Password123!',
          role
        };

        const result = await actorCreationService.createActor(request, mockAdmin.id);
        expect(result.success).toBe(false);
        expect(result.error).toContain('Insufficient authority');
      }
    });

    it('should allow Leader to create Usher and Member', async () => {
      mockActorRepository.findById.mockResolvedValue(mockLeader);

      const allowedRoles = [ActorRole.USHER, ActorRole.MEMBER];

      for (const role of allowedRoles) {
        const request: ActorCreationRequest = {
          username: `user-${role}`,
          email: `user-${role}@church.com`,
          password: 'Password123!',
          role
        };

        mockActorRepository.create.mockResolvedValue({
          id: `new-${role}-123` as ActorId,
          ...request,
          createdBy: mockLeader.id,
          createdAt: new Date(),
          lastLogin: null,
          isActive: true,
          passwordHash: '$2b$12$hashedpassword',
          suspensionRecord: null,
          assignedBranches: [],
          assignedDepartments: [],
          leadershipType: null
        });

        const result = await actorCreationService.createActor(request, mockLeader.id);
        expect(result.success).toBe(true);
      }
    });
  });

  describe('Role-specific assignment validation', () => {
    beforeEach(() => {
      mockActorRepository.findById.mockResolvedValue(mockSuperAdmin);
      mockActorRepository.countByRole.mockResolvedValue(0);
      mockAuthenticationService.hashPassword.mockResolvedValue('$2b$12$hashedpassword');
    });

    it('should require branch assignment for Admin role', async () => {
      const request: ActorCreationRequest = {
        username: 'newadmin',
        email: 'newadmin@church.com',
        password: 'Password123!',
        role: ActorRole.ADMIN
        // Missing assignedBranches
      };

      const result = await actorCreationService.createActor(request, mockSuperAdmin.id);

      expect(result.success).toBe(false);
      expect(result.error).toBe('Admin role requires at least one branch assignment');
    });

    it('should require leadership type for Leader role', async () => {
      const request: ActorCreationRequest = {
        username: 'newleader',
        email: 'newleader@church.com',
        password: 'Password123!',
        role: ActorRole.LEADER
        // Missing leadershipType
      };

      const result = await actorCreationService.createActor(request, mockSuperAdmin.id);

      expect(result.success).toBe(false);
      expect(result.error).toBe('Leader role requires leadership type specification');
    });

    it('should require branch assignment for Branch leader', async () => {
      const request: ActorCreationRequest = {
        username: 'branchleader',
        email: 'branchleader@church.com',
        password: 'Password123!',
        role: ActorRole.LEADER,
        leadershipType: LeadershipType.BRANCH
        // Missing assignedBranches
      };

      const result = await actorCreationService.createActor(request, mockSuperAdmin.id);

      expect(result.success).toBe(false);
      expect(result.error).toBe('Branch leader requires branch assignment');
    });

    it('should require department assignment for Department leader', async () => {
      const request: ActorCreationRequest = {
        username: 'deptleader',
        email: 'deptleader@church.com',
        password: 'Password123!',
        role: ActorRole.LEADER,
        leadershipType: LeadershipType.DEPARTMENT
        // Missing assignedDepartments
      };

      const result = await actorCreationService.createActor(request, mockSuperAdmin.id);

      expect(result.success).toBe(false);
      expect(result.error).toBe('Department leader requires department assignment');
    });

    it('should prevent Super_Admin from having specific assignments', async () => {
      const request: ActorCreationRequest = {
        username: 'newsuperadmin',
        email: 'newsuperadmin@church.com',
        password: 'Password123!',
        role: ActorRole.SUPER_ADMIN,
        assignedBranches: ['branch-1' as BranchId] // Should not have assignments
      };

      const result = await actorCreationService.createActor(request, mockSuperAdmin.id);

      expect(result.success).toBe(false);
      expect(result.error).toContain('should not have specific branch/department assignments');
    });

    it('should prevent Member from having leadership type', async () => {
      const request: ActorCreationRequest = {
        username: 'newmember',
        email: 'newmember@church.com',
        password: 'Password123!',
        role: ActorRole.MEMBER,
        leadershipType: LeadershipType.DEPARTMENT // Should not have leadership type
      };

      const result = await actorCreationService.createActor(request, mockSuperAdmin.id);

      expect(result.success).toBe(false);
      expect(result.error).toContain('should not have leadership type');
    });
  });

  describe('Utility methods', () => {
    beforeEach(() => {
      mockActorRepository.countByRole.mockResolvedValue(1);
    });

    it('should return current Super_Admin count', async () => {
      const count = await actorCreationService.getCurrentSuperAdminCount();
      expect(count).toBe(1);
      expect(mockActorRepository.countByRole).toHaveBeenCalledWith(ActorRole.SUPER_ADMIN);
    });

    it('should check if role can be assigned', () => {
      expect(actorCreationService.canAssignRole(ActorRole.SUPER_ADMIN, ActorRole.ADMIN)).toBe(true);
      expect(actorCreationService.canAssignRole(ActorRole.ADMIN, ActorRole.LEADER)).toBe(true);
      expect(actorCreationService.canAssignRole(ActorRole.LEADER, ActorRole.ADMIN)).toBe(false);
      expect(actorCreationService.canAssignRole(ActorRole.MEMBER, ActorRole.USHER)).toBe(false);
    });

    it('should return assignable roles for Super_Admin', () => {
      const assignableRoles = actorCreationService.getAssignableRoles(ActorRole.SUPER_ADMIN);
      expect(assignableRoles).toContain(ActorRole.ADMIN);
      expect(assignableRoles).toContain(ActorRole.LEADER);
      expect(assignableRoles).toContain(ActorRole.USHER);
      expect(assignableRoles).toContain(ActorRole.MEMBER);
      expect(assignableRoles).not.toContain(ActorRole.SYSTEM);
    });

    it('should return assignable roles for Admin', () => {
      const assignableRoles = actorCreationService.getAssignableRoles(ActorRole.ADMIN);
      expect(assignableRoles).toContain(ActorRole.LEADER);
      expect(assignableRoles).toContain(ActorRole.USHER);
      expect(assignableRoles).toContain(ActorRole.MEMBER);
      expect(assignableRoles).not.toContain(ActorRole.SUPER_ADMIN);
      expect(assignableRoles).not.toContain(ActorRole.ADMIN);
    });

    it('should return empty array for Member role', () => {
      const assignableRoles = actorCreationService.getAssignableRoles(ActorRole.MEMBER);
      expect(assignableRoles).toEqual([]);
    });
  });

  describe('Error handling', () => {
    beforeEach(() => {
      mockActorRepository.findById.mockResolvedValue(mockSuperAdmin);
      mockActorRepository.countByRole.mockResolvedValue(0);
      mockAuthenticationService.hashPassword.mockResolvedValue('$2b$12$hashedpassword');
    });

    it('should handle repository errors gracefully', async () => {
      mockActorRepository.create.mockRejectedValue(new Error('Database connection failed'));

      const request: ActorCreationRequest = {
        username: 'testuser',
        email: 'testuser@church.com',
        password: 'Password123!',
        role: ActorRole.MEMBER
      };

      const result = await actorCreationService.createActor(request, mockSuperAdmin.id);

      expect(result.success).toBe(false);
      expect(result.error).toBe('Database connection failed');
    });

    it('should handle password hashing errors', async () => {
      mockAuthenticationService.hashPassword.mockRejectedValue(new Error('Hashing failed'));

      const request: ActorCreationRequest = {
        username: 'testuser',
        email: 'testuser@church.com',
        password: 'Password123!',
        role: ActorRole.MEMBER
      };

      const result = await actorCreationService.createActor(request, mockSuperAdmin.id);

      expect(result.success).toBe(false);
      expect(result.error).toBe('Hashing failed');
    });

    it('should handle unknown errors', async () => {
      mockActorRepository.create.mockRejectedValue('Unknown error');

      const request: ActorCreationRequest = {
        username: 'testuser',
        email: 'testuser@church.com',
        password: 'Password123!',
        role: ActorRole.MEMBER
      };

      const result = await actorCreationService.createActor(request, mockSuperAdmin.id);

      expect(result.success).toBe(false);
      expect(result.error).toBe('Actor creation service error');
    });
  });
});