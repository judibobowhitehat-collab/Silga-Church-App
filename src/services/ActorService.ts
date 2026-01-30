import bcrypt from 'bcrypt';
import { v4 as uuidv4 } from 'uuid';
import {
  Actor,
  ActorCreationData,
  ActorId,
  ActorRole,
  LeadershipType,
  BranchId,
  DepartmentId
} from '../types';
import { ActorRepository } from '../repositories/ActorRepository';
import { AuditService } from './AuditService';
import { DataOwnershipService } from './DataOwnershipService';

export interface CreateActorRequest {
  username: string;
  email: string;
  password: string;
  role: ActorRole;
  createdBy: ActorId;
  leadershipType?: LeadershipType;
  assignedBranches?: BranchId[];
  assignedDepartments?: DepartmentId[];
}

export interface ActorCreationResult {
  actor: Actor;
  success: boolean;
  message: string;
}

/**
 * Actor Service
 * 
 * Handles business logic for actor management including:
 * - Actor creation with role assignment
 * - Super_Admin count validation
 * - Role hierarchy enforcement
 * - Data ownership assignment
 */
export class ActorService {
  private static readonly SALT_ROUNDS = 12;
  private static readonly MAX_SUPER_ADMINS = 3;

  constructor(
    private readonly actorRepository: ActorRepository,
    private readonly auditService: AuditService,
    private readonly dataOwnershipService: DataOwnershipService
  ) {}

  /**
   * Create a new actor with role assignment and validation
   * 
   * @param request - Actor creation request
   * @returns Actor creation result
   */
  async createActor(request: CreateActorRequest): Promise<ActorCreationResult> {
    try {
      // Validate Super_Admin count constraint
      if (request.role === ActorRole.SUPER_ADMIN) {
        const superAdminCount = await this.actorRepository.countByRole(ActorRole.SUPER_ADMIN);
        if (superAdminCount >= ActorService.MAX_SUPER_ADMINS) {
          return {
            actor: null as any,
            success: false,
            message: `Cannot create Super_Admin: maximum of ${ActorService.MAX_SUPER_ADMINS} allowed`
          };
        }
      }

      // Validate creator authority
      const creator = await this.actorRepository.findById(request.createdBy);
      if (!creator) {
        return {
          actor: null as any,
          success: false,
          message: 'Creator actor not found'
        };
      }

      if (!this.canCreateRole(creator.role, request.role)) {
        return {
          actor: null as any,
          success: false,
          message: `${creator.role} cannot create ${request.role} actors`
        };
      }

      // Validate leadership type assignment
      if (request.leadershipType && request.role !== ActorRole.LEADER) {
        return {
          actor: null as any,
          success: false,
          message: 'Leadership type can only be assigned to Leader role'
        };
      }

      // Check for duplicate username/email
      const existingByUsername = await this.actorRepository.findByUsername(request.username);
      if (existingByUsername) {
        return {
          actor: null as any,
          success: false,
          message: 'Username already exists'
        };
      }

      // Hash password
      const passwordHash = await bcrypt.hash(request.password, ActorService.SALT_ROUNDS);

      // Create actor data
      const actorData: ActorCreationData & { passwordHash: string } = {
        username: request.username,
        email: request.email,
        role: request.role,
        createdBy: request.createdBy,
        passwordHash,
        leadershipType: request.leadershipType,
        assignedBranches: request.assignedBranches || [],
        assignedDepartments: request.assignedDepartments || []
      };

      // Create the actor
      const actor = await this.actorRepository.create(actorData);

      // Assign data ownership
      await this.dataOwnershipService.assignOwnership(
        actor.id,
        'actors',
        request.createdBy
      );

      // Log the creation
      await this.auditService.logSimpleMutation(
        request.createdBy,
        actor.id,
        'create',
        null,
        {
          username: actor.username,
          email: actor.email,
          role: actor.role,
          leadershipType: actor.leadershipType
        }
      );

      return {
        actor,
        success: true,
        message: 'Actor created successfully'
      };

    } catch (error) {
      console.error('Error creating actor:', error);
      return {
        actor: null as any,
        success: false,
        message: 'Internal error creating actor'
      };
    }
  }

  /**
   * Get actor by ID with authority validation
   * 
   * @param actorId - Actor ID to retrieve
   * @param requestingActorId - ID of actor making the request
   * @returns Actor if authorized, null otherwise
   */
  async getActor(actorId: ActorId, requestingActorId: ActorId): Promise<Actor | null> {
    const requestingActor = await this.actorRepository.findById(requestingActorId);
    if (!requestingActor) {
      return null;
    }

    const targetActor = await this.actorRepository.findById(actorId);
    if (!targetActor) {
      return null;
    }

    // Super_Admins can view all actors
    if (requestingActor.role === ActorRole.SUPER_ADMIN) {
      return targetActor;
    }

    // Actors can view their own profile
    if (requestingActorId === actorId) {
      return targetActor;
    }

    // Admins can view actors in their assigned branches/departments
    if (requestingActor.role === ActorRole.ADMIN) {
      if (this.hasOverlappingAssignments(requestingActor, targetActor)) {
        return targetActor;
      }
    }

    // Leaders can view members under their leadership
    if (requestingActor.role === ActorRole.LEADER) {
      if (this.isUnderLeadership(requestingActor, targetActor)) {
        return targetActor;
      }
    }

    return null;
  }

  /**
   * Update actor role with authority validation
   * 
   * @param actorId - Actor ID to update
   * @param newRole - New role to assign
   * @param updatedBy - ID of actor making the update
   * @returns Update result
   */
  async updateActorRole(
    actorId: ActorId, 
    newRole: ActorRole, 
    updatedBy: ActorId
  ): Promise<ActorCreationResult> {
    try {
      const updater = await this.actorRepository.findById(updatedBy);
      if (!updater) {
        return {
          actor: null as any,
          success: false,
          message: 'Updater actor not found'
        };
      }

      const targetActor = await this.actorRepository.findById(actorId);
      if (!targetActor) {
        return {
          actor: null as any,
          success: false,
          message: 'Target actor not found'
        };
      }

      // Validate authority to update role
      if (!this.canCreateRole(updater.role, newRole)) {
        return {
          actor: null as any,
          success: false,
          message: `${updater.role} cannot assign ${newRole} role`
        };
      }

      // Validate Super_Admin count if promoting to Super_Admin
      if (newRole === ActorRole.SUPER_ADMIN && targetActor.role !== ActorRole.SUPER_ADMIN) {
        const superAdminCount = await this.actorRepository.countByRole(ActorRole.SUPER_ADMIN);
        if (superAdminCount >= ActorService.MAX_SUPER_ADMINS) {
          return {
            actor: null as any,
            success: false,
            message: `Cannot promote to Super_Admin: maximum of ${ActorService.MAX_SUPER_ADMINS} allowed`
          };
        }
      }

      const oldRole = targetActor.role;
      const updatedActor = await this.actorRepository.update(actorId, { role: newRole });

      // Log the role change
      await this.auditService.logMutation(
        updatedBy,
        actorId,
        'update',
        { role: oldRole },
        { role: newRole }
      );

      return {
        actor: updatedActor,
        success: true,
        message: 'Actor role updated successfully'
      };

    } catch (error) {
      console.error('Error updating actor role:', error);
      return {
        actor: null as any,
        success: false,
        message: 'Internal error updating actor role'
      };
    }
  }

  /**
   * Get actors by role with authority filtering
   * 
   * @param role - Role to filter by
   * @param requestingActorId - ID of actor making the request
   * @returns Array of actors the requesting actor can view
   */
  async getActorsByRole(role: ActorRole, requestingActorId: ActorId): Promise<Actor[]> {
    const requestingActor = await this.actorRepository.findById(requestingActorId);
    if (!requestingActor) {
      return [];
    }

    const actors = await this.actorRepository.findByRole(role);

    // Super_Admins can view all actors
    if (requestingActor.role === ActorRole.SUPER_ADMIN) {
      return actors;
    }

    // Filter based on authority scope
    return actors.filter(actor => {
      if (actor.id === requestingActorId) {
        return true; // Can always view own profile
      }

      if (requestingActor.role === ActorRole.ADMIN) {
        return this.hasOverlappingAssignments(requestingActor, actor);
      }

      if (requestingActor.role === ActorRole.LEADER) {
        return this.isUnderLeadership(requestingActor, actor);
      }

      return false;
    });
  }

  /**
   * Check if an actor role can create another actor role
   * 
   * @param creatorRole - Role of the creating actor
   * @param targetRole - Role to be created
   * @returns True if creation is allowed
   */
  private canCreateRole(creatorRole: ActorRole, targetRole: ActorRole): boolean {
    const roleHierarchy = {
      [ActorRole.SUPER_ADMIN]: [
        ActorRole.SUPER_ADMIN,
        ActorRole.ADMIN,
        ActorRole.LEADER,
        ActorRole.USHER,
        ActorRole.MEMBER
      ],
      [ActorRole.ADMIN]: [
        ActorRole.LEADER,
        ActorRole.USHER,
        ActorRole.MEMBER
      ],
      [ActorRole.LEADER]: [
        ActorRole.USHER,
        ActorRole.MEMBER
      ],
      [ActorRole.USHER]: [],
      [ActorRole.MEMBER]: [],
      [ActorRole.SYSTEM]: []
    };

    return roleHierarchy[creatorRole]?.includes(targetRole) || false;
  }

  /**
   * Check if two actors have overlapping branch/department assignments
   * 
   * @param actor1 - First actor
   * @param actor2 - Second actor
   * @returns True if they have overlapping assignments
   */
  private hasOverlappingAssignments(actor1: Actor, actor2: Actor): boolean {
    const branchOverlap = actor1.assignedBranches.some(branch => 
      actor2.assignedBranches.includes(branch)
    );
    
    const departmentOverlap = actor1.assignedDepartments.some(dept => 
      actor2.assignedDepartments.includes(dept)
    );

    return branchOverlap || departmentOverlap;
  }

  /**
   * Check if target actor is under the leadership of the leader actor
   * 
   * @param leader - Leader actor
   * @param target - Target actor to check
   * @returns True if target is under leadership
   */
  private isUnderLeadership(leader: Actor, target: Actor): boolean {
    // This would need to be implemented based on the specific
    // organizational structure relationships
    // For now, simplified to check overlapping assignments
    return this.hasOverlappingAssignments(leader, target);
  }
}