import { ActorService, CreateActorRequest } from '../ActorService';
import { ActorRepository } from '../../repositories/ActorRepository';
import { AuditService } from '../AuditService';
import { DataOwnershipService } from '../DataOwnershipService';
import { ActorRole, LeadershipType } from '../../types';

// Mock dependencies
jest.mock('../../repositories/ActorRepository');
jest.mock('../AuditService');
jest.mock('../DataOwnershipService');
jest.mock('bcrypt');

const mockActorRepository = new ActorRepository({} as any) as jest.Mocked<ActorRepository>;
const mockAuditService = new AuditService({} as any) as jest.Mocked<AuditService>;
const mockDataOwnershipService = new DataOwnershipService({} as any, {} as any) as jest.Mocked<DataOwnershipService>;

// Mock bcrypt
const bcrypt = require('bcrypt');
bcrypt.hash = jest.fn().mockResolvedValue('hashed_password');

describe('ActorService', () => {
  let actorService: ActorService;

  beforeEach(() => {
    jest.clearAllMocks();
    actorService = new ActorService(
      mockActorRepository,
      mockAuditService,
      mockDataOwnershipService
    );
  });

  describe('createActor', () => {
    const validRequest: CreateActorRequest = {
      username: 'testuser',
      email: 'test@example.com',
      password: 'password123',
      role: ActorRole.MEMBER,
      createdBy: 'creator-id'
    };

    const mockCreator = {
      id: 'creator-id',
      username: 'creator',
      email: 'creator@example.com',
      role: ActorRole.ADMIN,
      createdBy: 'super-admin-id',
      createdAt: new Date(),
      lastLogin: null,
      isActive: true,
      passwordHash: 'hashed',
      suspensionRecord: null,
      assignedBranches: [],
      assignedDepartments: [],
      leadershipType: null
    };

    const mockCreatedActor = {
      id: 'new-actor-id',
      username: 'testuser',
      email: 'test@example.com',
      role: ActorRole.MEMBER,
      createdBy: 'creator-id',
      createdAt: new Date(),
      lastLogin: null,
      isActive: true,
      passwordHash: 'hashed_password',
      suspensionRecord: null,
      assignedBranches: [],
      assignedDepartments: [],
      leadershipType: null
    };

    beforeEach(() => {
      mockActorRepository.findById.mockResolvedValue(mockCreator);
      mockActorRepository.findByUsername.mockResolvedValue(null);
      mockActorRepository.create.mockResolvedValue(mockCreatedActor);
      mockDataOwnershipService.assignOwnership.mockResolvedValue();
      mockAuditService.logMutation.mockResolvedValue({} as any);
    });

    it('should successfully create a new actor', async () => {
      const result = await actorService.createActor(validRequest);

      expect(result.success).toBe(true);
      expect(result.actor).toEqual(mockCreatedActor);
      expect(result.message).toBe('Actor created successfully');
      
      expect(mockActorRepository.create).toHaveBeenCalledWith({
        username: 'testuser',
        email: 'test@example.com',
        role: ActorRole.MEMBER,
        createdBy: 'creator-id',
        passwordHash: 'hashed_password',
        leadershipType: undefined,
        assignedBranches: [],
        assignedDepartments: []
      });

      expect(mockDataOwnershipService.assignOwnership).toHaveBeenCalledWith(
        'new-actor-id',
        'actors',
        'creator-id'
      );

      expect(mockAuditService.logMutation).toHaveBeenCalled();
    });

    it('should enforce Super_Admin count limit', async () => {
      const superAdminRequest = {
        ...validRequest,
        role: ActorRole.SUPER_ADMIN
      };

      mockActorRepository.countByRole.mockResolvedValue(3); // Already at max

      const result = await actorService.createActor(superAdminRequest);

      expect(result.success).toBe(false);
      expect(result.message).toContain('maximum of 3 allowed');
      expect(mockActorRepository.create).not.toHaveBeenCalled();
    });

    it('should validate creator authority', async () => {
      const memberCreator = {
        ...mockCreator,
        role: ActorRole.MEMBER
      };
      mockActorRepository.findById.mockResolvedValue(memberCreator);

      const result = await actorService.createActor(validRequest);

      expect(result.success).toBe(false);
      expect(result.message).toContain('cannot create');
      expect(mockActorRepository.create).not.toHaveBeenCalled();
    });

    it('should validate leadership type assignment', async () => {
      const invalidRequest = {
        ...validRequest,
        role: ActorRole.MEMBER,
        leadershipType: LeadershipType.BRANCH
      };

      const result = await actorService.createActor(invalidRequest);

      expect(result.success).toBe(false);
      expect(result.message).toContain('Leadership type can only be assigned to Leader role');
      expect(mockActorRepository.create).not.toHaveBeenCalled();
    });

    it('should check for duplicate username', async () => {
      mockActorRepository.findByUsername.mockResolvedValue(mockCreatedActor);

      const result = await actorService.createActor(validRequest);

      expect(result.success).toBe(false);
      expect(result.message).toBe('Username already exists');
      expect(mockActorRepository.create).not.toHaveBeenCalled();
    });

    it('should handle creator not found', async () => {
      mockActorRepository.findById.mockResolvedValue(null);

      const result = await actorService.createActor(validRequest);

      expect(result.success).toBe(false);
      expect(result.message).toBe('Creator actor not found');
      expect(mockActorRepository.create).not.toHaveBeenCalled();
    });

    it('should allow Super_Admin to create any role', async () => {
      const superAdminCreator = {
        ...mockCreator,
        role: ActorRole.SUPER_ADMIN
      };
      mockActorRepository.findById.mockResolvedValue(superAdminCreator);
      mockActorRepository.countByRole.mockResolvedValue(2); // Under limit

      const superAdminRequest = {
        ...validRequest,
        role: ActorRole.SUPER_ADMIN
      };

      const result = await actorService.createActor(superAdminRequest);

      expect(result.success).toBe(true);
      expect(mockActorRepository.create).toHaveBeenCalled();
    });

    it('should allow Admin to create Leader, Usher, and Member', async () => {
      const leaderRequest = {
        ...validRequest,
        role: ActorRole.LEADER,
        leadershipType: LeadershipType.DEPARTMENT
      };

      const result = await actorService.createActor(leaderRequest);

      expect(result.success).toBe(true);
      expect(mockActorRepository.create).toHaveBeenCalled();
    });

    it('should prevent Admin from creating Super_Admin', async () => {
      const superAdminRequest = {
        ...validRequest,
        role: ActorRole.SUPER_ADMIN
      };

      const result = await actorService.createActor(superAdminRequest);

      expect(result.success).toBe(false);
      expect(result.message).toContain('cannot create');
      expect(mockActorRepository.create).not.toHaveBeenCalled();
    });
  });

  describe('updateActorRole', () => {
    const mockUpdater = {
      id: 'updater-id',
      username: 'updater',
      email: 'updater@example.com',
      role: ActorRole.SUPER_ADMIN,
      createdBy: 'system',
      createdAt: new Date(),
      lastLogin: null,
      isActive: true,
      passwordHash: 'hashed',
      suspensionRecord: null,
      assignedBranches: [],
      assignedDepartments: [],
      leadershipType: null
    };

    const mockTargetActor = {
      id: 'target-id',
      username: 'target',
      email: 'target@example.com',
      role: ActorRole.MEMBER,
      createdBy: 'admin-id',
      createdAt: new Date(),
      lastLogin: null,
      isActive: true,
      passwordHash: 'hashed',
      suspensionRecord: null,
      assignedBranches: [],
      assignedDepartments: [],
      leadershipType: null
    };

    beforeEach(() => {
      mockActorRepository.findById
        .mockResolvedValueOnce(mockUpdater)
        .mockResolvedValueOnce(mockTargetActor);
      mockActorRepository.update.mockResolvedValue({
        ...mockTargetActor,
        role: ActorRole.LEADER
      });
      mockAuditService.logMutation.mockResolvedValue({} as any);
    });

    it('should successfully update actor role', async () => {
      const result = await actorService.updateActorRole(
        'target-id',
        ActorRole.LEADER,
        'updater-id'
      );

      expect(result.success).toBe(true);
      expect(result.actor.role).toBe(ActorRole.LEADER);
      expect(mockActorRepository.update).toHaveBeenCalledWith('target-id', {
        role: ActorRole.LEADER
      });
      expect(mockAuditService.logMutation).toHaveBeenCalled();
    });

    it('should enforce Super_Admin count when promoting to Super_Admin', async () => {
      mockActorRepository.countByRole.mockResolvedValue(3); // Already at max

      const result = await actorService.updateActorRole(
        'target-id',
        ActorRole.SUPER_ADMIN,
        'updater-id'
      );

      expect(result.success).toBe(false);
      expect(result.message).toContain('maximum of 3 allowed');
      expect(mockActorRepository.update).not.toHaveBeenCalled();
    });
  });

  describe('role hierarchy validation', () => {
    it('should allow Super_Admin to create all roles', async () => {
      const service = actorService as any;
      
      expect(service.canCreateRole(ActorRole.SUPER_ADMIN, ActorRole.SUPER_ADMIN)).toBe(true);
      expect(service.canCreateRole(ActorRole.SUPER_ADMIN, ActorRole.ADMIN)).toBe(true);
      expect(service.canCreateRole(ActorRole.SUPER_ADMIN, ActorRole.LEADER)).toBe(true);
      expect(service.canCreateRole(ActorRole.SUPER_ADMIN, ActorRole.USHER)).toBe(true);
      expect(service.canCreateRole(ActorRole.SUPER_ADMIN, ActorRole.MEMBER)).toBe(true);
    });

    it('should allow Admin to create Leader, Usher, and Member', async () => {
      const service = actorService as any;
      
      expect(service.canCreateRole(ActorRole.ADMIN, ActorRole.SUPER_ADMIN)).toBe(false);
      expect(service.canCreateRole(ActorRole.ADMIN, ActorRole.ADMIN)).toBe(false);
      expect(service.canCreateRole(ActorRole.ADMIN, ActorRole.LEADER)).toBe(true);
      expect(service.canCreateRole(ActorRole.ADMIN, ActorRole.USHER)).toBe(true);
      expect(service.canCreateRole(ActorRole.ADMIN, ActorRole.MEMBER)).toBe(true);
    });

    it('should allow Leader to create Usher and Member', async () => {
      const service = actorService as any;
      
      expect(service.canCreateRole(ActorRole.LEADER, ActorRole.SUPER_ADMIN)).toBe(false);
      expect(service.canCreateRole(ActorRole.LEADER, ActorRole.ADMIN)).toBe(false);
      expect(service.canCreateRole(ActorRole.LEADER, ActorRole.LEADER)).toBe(false);
      expect(service.canCreateRole(ActorRole.LEADER, ActorRole.USHER)).toBe(true);
      expect(service.canCreateRole(ActorRole.LEADER, ActorRole.MEMBER)).toBe(true);
    });

    it('should not allow Usher or Member to create any roles', async () => {
      const service = actorService as any;
      
      expect(service.canCreateRole(ActorRole.USHER, ActorRole.MEMBER)).toBe(false);
      expect(service.canCreateRole(ActorRole.MEMBER, ActorRole.MEMBER)).toBe(false);
    });
  });
});