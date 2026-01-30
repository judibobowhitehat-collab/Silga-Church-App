import { v4 as uuidv4 } from 'uuid';
import {
  Actor,
  ActorCreationData,
  ActorId,
  ActorRole,
  LeadershipType,
  BranchId,
  DepartmentId,
  MAX_SUPER_ADMIN_COUNT,
  AUTHORITY_HIERARCHY
} from '../types';

export interface ActorCreationServiceDependencies {
  actorRepository: ActorRepository;
  auditService: AuditService;
  authenticationService: AuthenticationService;
}

export interface ActorRepository {
  findById(id: ActorId): Promise<Actor | null>;
  create(actorData: ActorCreationData & { passwordHash: string }): Promise<Actor>;
  countByRole(role: ActorRole): Promise<number>;
  findByRole(role: ActorRole, includeInactive?: boolean): Promise<Actor[]>;
}

export interface AuditService {
  logActorCreation(createdActorId: ActorId, creatorId: ActorId, metadata?: any): Promise<void>;
  logRoleAssignment(actorId: ActorId, assignedBy: ActorId, oldRole: ActorRole | null, newRole: ActorRole): Promise<void>;
}

export interface AuthenticationService {
  hashPassword(password: string): Promise<string>;
}

export interface ActorCreationRequest {
  username: string;
  email: string;
  password: string;
  role: ActorRole;
  assignedBranches?: BranchId[];
  assignedDepartments?: DepartmentId[];
  leadershipType?: LeadershipType;
}

export interface ActorCreationResult {
  success: boolean;
  actor: Actor | null;
  error: string | null;
}

/**
 * Actor Creation Service
 * 
 * Handles the creation of new actors with proper role assignment, validation,
 * and hierarchical authority enforcement. Implements requirements 1.2 and 1.4.
 */
export class ActorCreationService {
  constructor(private readonly dependencies: ActorCreationServiceDependencies) {}

  /**
   * Create a new actor with comprehensive validation and role assignment
   * 
   * @param request - Actor creation request data
   * @param creatorId - ID of the actor creating this new actor
   * @returns Actor creation result
   */
  async createActor(request: ActorCreationRequest, creatorId: ActorId): Promise<ActorCreationResult> {
    try {
      // Step 1: Validate creator authority
      const creator = await this.dependencies.actorRepository.findById(creatorId);
      if (!creator) {
        return {
          success: false,
          actor: null,
          error: 'Creator not found'
        };
      }

      if (!creator.isActive || creator.suspensionRecord?.isActive) {
        return {
          success: false,
          actor: null,
          error: 'Creator account is suspended or inactive'
        };
      }

      // Step 2: Validate hierarchical authority for role assignment
      const authorityValidation = this.validateRoleAssignmentAuthority(creator.role, request.role);
      if (!authorityValidation.isValid) {
        return {
          success: false,
          actor: null,
          error: authorityValidation.error
        };
      }

      // Step 3: Validate Super_Admin count constraint
      if (request.role === ActorRole.SUPER_ADMIN) {
        const superAdminValidation = await this.validateSuperAdminCount();
        if (!superAdminValidation.isValid) {
          return {
            success: false,
            actor: null,
            error: superAdminValidation.error
          };
        }
      }

      // Step 4: Validate role-specific assignments
      const roleValidation = this.validateRoleSpecificAssignments(request);
      if (!roleValidation.isValid) {
        return {
          success: false,
          actor: null,
          error: roleValidation.error
        };
      }

      // Step 5: Generate unique identity and hash password
      const actorId = uuidv4() as ActorId;
      const passwordHash = await this.dependencies.authenticationService.hashPassword(request.password);

      // Step 6: Prepare actor creation data
      const actorData: ActorCreationData & { passwordHash: string } = {
        username: request.username,
        email: request.email,
        password: request.password, // Will be ignored in favor of passwordHash
        passwordHash,
        role: request.role,
        assignedBranches: request.assignedBranches || [],
        assignedDepartments: request.assignedDepartments || [],
        leadershipType: request.leadershipType || null
      };

      // Step 7: Create the actor
      const actor = await this.dependencies.actorRepository.create(actorData);

      // Step 8: Log the creation and role assignment
      await this.dependencies.auditService.logActorCreation(actor.id, creatorId, {
        assignedRole: request.role,
        assignedBranches: request.assignedBranches,
        assignedDepartments: request.assignedDepartments,
        leadershipType: request.leadershipType
      });

      await this.dependencies.auditService.logRoleAssignment(
        actor.id,
        creatorId,
        null, // No previous role
        request.role
      );

      return {
        success: true,
        actor,
        error: null
      };

    } catch (error) {
      console.error('Actor creation error:', error);
      return {
        success: false,
        actor: null,
        error: error instanceof Error ? error.message : 'Actor creation service error'
      };
    }
  }

  /**
   * Validate that the creator has authority to assign the requested role
   * 
   * @param creatorRole - Role of the actor creating the new actor
   * @param targetRole - Role being assigned to the new actor
   * @returns Validation result
   */
  private validateRoleAssignmentAuthority(
    creatorRole: ActorRole, 
    targetRole: ActorRole
  ): { isValid: boolean; error?: string } {
    const creatorAuthority = AUTHORITY_HIERARCHY[creatorRole];
    const targetAuthority = AUTHORITY_HIERARCHY[targetRole];

    // System role can create any role
    if (creatorRole === ActorRole.SYSTEM) {
      return { isValid: true };
    }

    // Super_Admin can create any role except System
    if (creatorRole === ActorRole.SUPER_ADMIN && targetRole !== ActorRole.SYSTEM) {
      return { isValid: true };
    }

    // Admin can create Leader, Usher, and Member roles
    if (creatorRole === ActorRole.ADMIN && 
        [ActorRole.LEADER, ActorRole.USHER, ActorRole.MEMBER].includes(targetRole)) {
      return { isValid: true };
    }

    // Leader can create Usher and Member roles
    if (creatorRole === ActorRole.LEADER && 
        [ActorRole.USHER, ActorRole.MEMBER].includes(targetRole)) {
      return { isValid: true };
    }

    // No other roles can create actors
    return {
      isValid: false,
      error: `Insufficient authority: ${creatorRole} cannot create ${targetRole} role`
    };
  }

  /**
   * Validate Super_Admin count constraint
   * 
   * @returns Validation result
   */
  private async validateSuperAdminCount(): Promise<{ isValid: boolean; error?: string }> {
    const currentCount = await this.dependencies.actorRepository.countByRole(ActorRole.SUPER_ADMIN);
    
    if (currentCount >= MAX_SUPER_ADMIN_COUNT) {
      return {
        isValid: false,
        error: `Cannot create Super_Admin: maximum count of ${MAX_SUPER_ADMIN_COUNT} reached (current: ${currentCount})`
      };
    }

    return { isValid: true };
  }

  /**
   * Validate role-specific assignments and constraints
   * 
   * @param request - Actor creation request
   * @returns Validation result
   */
  private validateRoleSpecificAssignments(
    request: ActorCreationRequest
  ): { isValid: boolean; error?: string } {
    // Super_Admin and System roles should not have specific assignments
    if ([ActorRole.SUPER_ADMIN, ActorRole.SYSTEM].includes(request.role)) {
      if (request.assignedBranches?.length || request.assignedDepartments?.length || request.leadershipType) {
        return {
          isValid: false,
          error: `${request.role} role should not have specific branch/department assignments`
        };
      }
    }

    // Admin role should have branch assignments
    if (request.role === ActorRole.ADMIN) {
      if (!request.assignedBranches?.length) {
        return {
          isValid: false,
          error: 'Admin role requires at least one branch assignment'
        };
      }
    }

    // Leader role should have leadership type and appropriate assignments
    if (request.role === ActorRole.LEADER) {
      if (!request.leadershipType) {
        return {
          isValid: false,
          error: 'Leader role requires leadership type specification'
        };
      }

      // Validate leadership type assignments
      switch (request.leadershipType) {
        case LeadershipType.BRANCH:
          if (!request.assignedBranches?.length) {
            return {
              isValid: false,
              error: 'Branch leader requires branch assignment'
            };
          }
          break;
        case LeadershipType.DEPARTMENT:
          if (!request.assignedDepartments?.length) {
            return {
              isValid: false,
              error: 'Department leader requires department assignment'
            };
          }
          break;
        case LeadershipType.SECTION:
        case LeadershipType.HOMECELL:
          // These will be assigned after creation through separate processes
          break;
      }
    }

    // Usher and Member roles should have minimal assignments
    if ([ActorRole.USHER, ActorRole.MEMBER].includes(request.role)) {
      if (request.leadershipType) {
        return {
          isValid: false,
          error: `${request.role} role should not have leadership type`
        };
      }
    }

    return { isValid: true };
  }

  /**
   * Get current Super_Admin count
   * 
   * @returns Current number of active Super_Admin actors
   */
  async getCurrentSuperAdminCount(): Promise<number> {
    return this.dependencies.actorRepository.countByRole(ActorRole.SUPER_ADMIN);
  }

  /**
   * Check if a role can be assigned by the given creator
   * 
   * @param creatorRole - Role of the creator
   * @param targetRole - Role to be assigned
   * @returns True if assignment is allowed
   */
  canAssignRole(creatorRole: ActorRole, targetRole: ActorRole): boolean {
    return this.validateRoleAssignmentAuthority(creatorRole, targetRole).isValid;
  }

  /**
   * Get available roles that can be assigned by the given creator
   * 
   * @param creatorRole - Role of the creator
   * @returns Array of roles that can be assigned
   */
  getAssignableRoles(creatorRole: ActorRole): ActorRole[] {
    const assignableRoles: ActorRole[] = [];

    for (const role of Object.values(ActorRole)) {
      if (this.canAssignRole(creatorRole, role)) {
        assignableRoles.push(role);
      }
    }

    return assignableRoles;
  }
}