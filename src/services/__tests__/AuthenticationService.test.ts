import { AuthenticationService } from '../AuthenticationService';
import {
  Actor,
  ActorCreationData,
  Credentials,
  ActorRole,
  SessionInfo,
  ActorId,
  SessionId
} from '../../types';

// Mock dependencies
const mockActorRepository = {
  findByUsername: jest.fn(),
  findById: jest.fn(),
  create: jest.fn(),
  countByRole: jest.fn(),
  updateLastLogin: jest.fn()
};

const mockSessionRepository = {
  create: jest.fn(),
  findByToken: jest.fn(),
  invalidate: jest.fn(),
  invalidateAllForActor: jest.fn(),
  cleanup: jest.fn()
};

const mockAuditService = {
  logAuthentication: jest.fn(),
  logActorCreation: jest.fn()
};

describe('AuthenticationService', () => {
  let authService: AuthenticationService;
  let mockActor: Actor;
  let mockSessionInfo: SessionInfo;

  beforeEach(() => {
    // Reset all mocks
    jest.clearAllMocks();
    
    // Set up environment variable for testing
    process.env.JWT_SECRET = 'test-secret-key';

    authService = new AuthenticationService({
      actorRepository: mockActorRepository,
      sessionRepository: mockSessionRepository,
      auditService: mockAuditService
    });

    // Mock actor data
    mockActor = {
      id: 'actor-123' as ActorId,
      username: 'testuser',
      email: 'test@example.com',
      role: ActorRole.MEMBER,
      createdBy: 'creator-123' as ActorId,
      createdAt: new Date('2024-01-01'),
      lastLogin: null,
      isActive: true,
      passwordHash: '$2b$12$hashedpassword',
      suspensionRecord: null,
      assignedBranches: [],
      assignedDepartments: [],
      leadershipType: null
    };

    // Mock session info
    mockSessionInfo = {
      sessionId: 'session-123' as SessionId,
      actorId: 'actor-123' as ActorId,
      createdAt: new Date(),
      expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000), // 24 hours from now
      isValid: true,
      ipAddress: '127.0.0.1',
      userAgent: 'test-agent'
    };
  });

  describe('authenticate', () => {
    const credentials: Credentials = {
      username: 'testuser',
      password: 'password123'
    };

    it('should successfully authenticate valid credentials', async () => {
      // Mock successful authentication flow
      mockActorRepository.findByUsername.mockResolvedValue(mockActor);
      mockSessionRepository.create.mockResolvedValue(mockSessionInfo);
      
      // Mock bcrypt.compare to return true
      const bcrypt = require('bcrypt');
      jest.spyOn(bcrypt, 'compare').mockResolvedValue(true);

      const result = await authService.authenticate(credentials, '127.0.0.1', 'test-agent');

      expect(result.success).toBe(true);
      expect(result.actor).toEqual(mockActor);
      expect(result.sessionToken).toBeTruthy();
      expect(result.refreshToken).toBeTruthy();
      expect(result.expiresAt).toBeTruthy();
      expect(result.error).toBeNull();

      // Verify repository calls
      expect(mockActorRepository.findByUsername).toHaveBeenCalledWith('testuser');
      expect(mockSessionRepository.create).toHaveBeenCalled();
      expect(mockActorRepository.updateLastLogin).toHaveBeenCalledWith(mockActor.id, expect.any(Date));
      expect(mockAuditService.logAuthentication).toHaveBeenCalledWith(
        mockActor.id,
        true,
        '127.0.0.1',
        'test-agent'
      );
    });

    it('should fail authentication for non-existent user', async () => {
      mockActorRepository.findByUsername.mockResolvedValue(null);

      const result = await authService.authenticate(credentials, '127.0.0.1', 'test-agent');

      expect(result.success).toBe(false);
      expect(result.actor).toBeNull();
      expect(result.sessionToken).toBeNull();
      expect(result.error).toBe('Invalid credentials');

      expect(mockAuditService.logAuthentication).toHaveBeenCalledWith(
        'unknown',
        false,
        '127.0.0.1',
        'test-agent'
      );
    });

    it('should fail authentication for suspended actor', async () => {
      const suspendedActor = {
        ...mockActor,
        suspensionRecord: {
          id: 'suspension-123',
          suspendedActor: mockActor.id,
          suspendedBy: 'admin-123' as ActorId,
          reason: 'Test suspension',
          suspendedAt: new Date(),
          liftedAt: null,
          liftedBy: null,
          isActive: true,
          notes: null
        }
      };

      mockActorRepository.findByUsername.mockResolvedValue(suspendedActor);

      const result = await authService.authenticate(credentials, '127.0.0.1', 'test-agent');

      expect(result.success).toBe(false);
      expect(result.error).toBe('Account is suspended or inactive');

      expect(mockAuditService.logAuthentication).toHaveBeenCalledWith(
        suspendedActor.id,
        false,
        '127.0.0.1',
        'test-agent'
      );
    });

    it('should fail authentication for invalid password', async () => {
      mockActorRepository.findByUsername.mockResolvedValue(mockActor);
      
      // Mock bcrypt.compare to return false
      const bcrypt = require('bcrypt');
      jest.spyOn(bcrypt, 'compare').mockResolvedValue(false);

      const result = await authService.authenticate(credentials, '127.0.0.1', 'test-agent');

      expect(result.success).toBe(false);
      expect(result.error).toBe('Invalid credentials');

      expect(mockAuditService.logAuthentication).toHaveBeenCalledWith(
        mockActor.id,
        false,
        '127.0.0.1',
        'test-agent'
      );
    });

    it('should handle authentication service errors gracefully', async () => {
      mockActorRepository.findByUsername.mockRejectedValue(new Error('Database error'));

      const result = await authService.authenticate(credentials, '127.0.0.1', 'test-agent');

      expect(result.success).toBe(false);
      expect(result.error).toBe('Authentication service error');
    });
  });

  describe('validateSession', () => {
    it('should validate a valid session token', async () => {
      mockSessionRepository.findByToken.mockResolvedValue(mockSessionInfo);
      mockActorRepository.findById.mockResolvedValue(mockActor);

      // Create a valid JWT token for testing
      const jwt = require('jsonwebtoken');
      const token = jwt.sign(
        {
          actorId: mockActor.id,
          sessionId: mockSessionInfo.sessionId,
          type: 'session'
        },
        'test-secret-key',
        { expiresIn: '24h' }
      );

      const result = await authService.validateSession(token);

      expect(result).toEqual(mockSessionInfo);
      expect(mockSessionRepository.findByToken).toHaveBeenCalledWith(mockSessionInfo.sessionId);
      expect(mockActorRepository.findById).toHaveBeenCalledWith(mockActor.id);
    });

    it('should return null for invalid token', async () => {
      const result = await authService.validateSession('invalid-token');

      expect(result).toBeNull();
    });

    it('should return null for expired session', async () => {
      const expiredSession = {
        ...mockSessionInfo,
        expiresAt: new Date(Date.now() - 1000) // 1 second ago
      };

      mockSessionRepository.findByToken.mockResolvedValue(expiredSession);

      const jwt = require('jsonwebtoken');
      const token = jwt.sign(
        {
          actorId: mockActor.id,
          sessionId: mockSessionInfo.sessionId,
          type: 'session'
        },
        'test-secret-key',
        { expiresIn: '24h' }
      );

      const result = await authService.validateSession(token);

      expect(result).toBeNull();
      expect(mockSessionRepository.invalidate).toHaveBeenCalledWith(expiredSession.sessionId);
    });

    it('should return null for suspended actor', async () => {
      const suspendedActor = {
        ...mockActor,
        suspensionRecord: {
          id: 'suspension-123',
          suspendedActor: mockActor.id,
          suspendedBy: 'admin-123' as ActorId,
          reason: 'Test suspension',
          suspendedAt: new Date(),
          liftedAt: null,
          liftedBy: null,
          isActive: true,
          notes: null
        }
      };

      mockSessionRepository.findByToken.mockResolvedValue(mockSessionInfo);
      mockActorRepository.findById.mockResolvedValue(suspendedActor);

      const jwt = require('jsonwebtoken');
      const token = jwt.sign(
        {
          actorId: mockActor.id,
          sessionId: mockSessionInfo.sessionId,
          type: 'session'
        },
        'test-secret-key',
        { expiresIn: '24h' }
      );

      const result = await authService.validateSession(token);

      expect(result).toBeNull();
      expect(mockSessionRepository.invalidate).toHaveBeenCalledWith(mockSessionInfo.sessionId);
    });
  });

  describe('revokeSession', () => {
    it('should revoke a valid session', async () => {
      const jwt = require('jsonwebtoken');
      const token = jwt.sign(
        {
          actorId: mockActor.id,
          sessionId: mockSessionInfo.sessionId,
          type: 'session'
        },
        'test-secret-key',
        { expiresIn: '24h' }
      );

      await authService.revokeSession(token);

      expect(mockSessionRepository.invalidate).toHaveBeenCalledWith(mockSessionInfo.sessionId);
    });

    it('should handle invalid tokens gracefully', async () => {
      // Should not throw an error
      await expect(authService.revokeSession('invalid-token')).resolves.toBeUndefined();
    });
  });

  describe('createActor', () => {
    const actorData: ActorCreationData = {
      username: 'newuser',
      email: 'newuser@example.com',
      password: 'password123',
      role: ActorRole.MEMBER
    };

    it('should create a new actor successfully', async () => {
      mockActorRepository.countByRole.mockResolvedValue(0);
      mockActorRepository.create.mockResolvedValue(mockActor);

      const result = await authService.createActor(actorData, 'creator-123' as ActorId);

      expect(result).toEqual(mockActor);
      expect(mockActorRepository.create).toHaveBeenCalledWith({
        ...actorData,
        passwordHash: expect.any(String)
      });
      expect(mockAuditService.logActorCreation).toHaveBeenCalledWith(
        mockActor.id,
        'creator-123'
      );
    });

    it('should enforce Super_Admin count constraint', async () => {
      const superAdminData = {
        ...actorData,
        role: ActorRole.SUPER_ADMIN
      };

      mockActorRepository.countByRole.mockResolvedValue(3); // Already at max

      await expect(
        authService.createActor(superAdminData, 'creator-123' as ActorId)
      ).rejects.toThrow('Cannot create Super_Admin: maximum count of 3 reached');

      expect(mockActorRepository.create).not.toHaveBeenCalled();
    });
  });

  describe('password hashing', () => {
    it('should hash passwords securely', async () => {
      const password = 'testpassword123';
      const hash = await authService.hashPassword(password);

      expect(hash).toBeTruthy();
      expect(hash).not.toBe(password);
      expect(hash.startsWith('$2b$')).toBe(true); // bcrypt hash format
    });

    it('should verify passwords correctly', async () => {
      const password = 'testpassword123';
      const hash = await authService.hashPassword(password);

      const isValid = await authService.verifyPassword(password, hash);
      const isInvalid = await authService.verifyPassword('wrongpassword', hash);

      expect(isValid).toBe(true);
      expect(isInvalid).toBe(false);
    });
  });

  describe('session management', () => {
    it('should revoke all sessions for an actor', async () => {
      await authService.revokeAllSessions('actor-123' as ActorId);

      expect(mockSessionRepository.invalidateAllForActor).toHaveBeenCalledWith('actor-123');
    });

    it('should clean up expired sessions', async () => {
      await authService.cleanupExpiredSessions();

      expect(mockSessionRepository.cleanup).toHaveBeenCalled();
    });
  });
});