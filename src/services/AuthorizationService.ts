import { Pool } from 'pg';
import {
  Actor,
  ActorId,
  ActorRole,
  BranchId,
  DepartmentId,
  SectionId,
  EntityId
} from '../types';
import { ActorRepository } from '../repositories/ActorRepository';
import { AuditService } from './AuditService';

export enum Permission {
  CREATE = 'create',
  READ = 'read',
  UPDATE = 'update',
  DELETE = 'delete',
  ASSIGN_ROLE = 'assign_role',
  SUSPEND = 'suspend',
  VIEW_REPORTS = 'view_reports',
  MANAGE_ATTENDANCE = 'manage_attendance'
}

export enum ResourceType {
  ACTOR = 'actor',
  BRANCH = 'branch',
  DEPARTMENT = 'department',
  SECTION = 'section',
  HOMECELL = 'homecell',
  ATTENDANCE_RECORD = 'attendance_record',
  REPORT = 'report',
  ANNOUNCEMENT = 'announcement'
}

export interface PermissionCheck {
  actorId: ActorId;
  resourceType: ResourceType;
  resourceId?: EntityId;
  permission: Permission;
}

export interface PermissionResult {
  granted: boolean;
  reason: string;
}

export interface DataVisibilityFilter {
  actorId: ActorId;
  dataType: ResourceType;
  filters: Record<string, any>;
}

/**
 * Authorization Service
 * 
 * Implements role-based access control (RBAC) with hierarchical permissions
 * and data visibility scoping. Enforces the principle that actors can only
 * access data within their authority scope.
 */
export class AuthorizationService {
  constructor(
    private readonly db: Pool,
    private readonly actorRepository: ActorRepository,
    private readonly auditService: AuditService
  ) {}

  /**
   * Check if an actor has permission to perform an action on a resource
   * 
   * @param check - Permission check parameters
   * @returns Permission result with granted status and reason
   */
  async checkPermission(check: PermissionCheck): Promise<PermissionResult> {
    try {
      const actor = await this.actorRepository.findById(check.actorId);
      if (!actor) {
        return {
          granted: false,
          reason: 'Actor not found'
        };
      }

      if (!actor.isActive) {
        return {
          granted: false,
          reason: 'Actor is inactive'
        };
      }

      if (actor.suspensionRecord?.isActive) {
        return {
          granted: false,
          reason: 'Actor is suspended'
        };
      }

      // Log access attempt
      await this.auditService.logAccess(
        check.actorId,
        check.resourceId || 'system',
        'access'
      );

      // Check role-based permissions
      const rolePermission = this.checkRolePermission(actor.role, check.permission, check.resourceType);
      if (!rolePermission.granted) {
        return rolePermission;
      }

      // Check scope-based permissions if resource ID is provided
      if (check.resourceId) {
        const scopePermission = await this.checkScopePermission(actor, check);
        if (!scopePermission.granted) {
          return scopePermission;
        }
      }

      return {
        granted: true,
        reason: 'Permission granted'
      };

    } catch (error) {
      console.error('Error checking permission:', error);
      return {
        granted: false,
        reason: 'Internal error checking permission'
      };
    }
  }

  /**
   * Get data visibility filters for an actor based on their role and scope
   * 
   * @param filter - Data visibility filter parameters
   * @returns SQL WHERE clause conditions and parameters
   */
  async getDataVisibilityFilter(filter: DataVisibilityFilter): Promise<{
    whereClause: string;
    parameters: any[];
  }> {
    const actor = await this.actorRepository.findById(filter.actorId);
    if (!actor) {
      return {
        whereClause: '1 = 0', // No access
        parameters: []
      };
    }

    switch (actor.role) {
      case ActorRole.SUPER_ADMIN:
        return this.getSuperAdminVisibility(filter);
      
      case ActorRole.ADMIN:
        return this.getAdminVisibility(actor, filter);
      
      case ActorRole.LEADER:
        return this.getLeaderVisibility(actor, filter);
      
      case ActorRole.USHER:
        return this.getUsherVisibility(actor, filter);
      
      case ActorRole.MEMBER:
        return this.getMemberVisibility(actor, filter);
      
      default:
        return {
          whereClause: '1 = 0',
          parameters: []
        };
    }
  }

  /**
   * Validate data ownership for an actor
   * 
   * @param actorId - ID of the actor
   * @param entityId - ID of the data entity
   * @param entityType - Type of the data entity
   * @returns True if actor owns the data or has authority over it
   */
  async validateDataOwnership(
    actorId: ActorId,
    entityId: EntityId,
    entityType: string
  ): Promise<boolean> {
    const actor = await this.actorRepository.findById(actorId);
    if (!actor) return false;

    // Super_Admins have access to all data
    if (actor.role === ActorRole.SUPER_ADMIN) return true;

    // Check direct ownership
    const ownershipQuery = `
      SELECT owner_id FROM data_ownership 
      WHERE entity_id = $1 AND entity_type = $2
    `;
    const ownershipResult = await this.db.query(ownershipQuery, [entityId, entityType]);
    
    if (ownershipResult.rows.length > 0) {
      const ownerId = ownershipResult.rows[0].owner_id;
      
      // Direct ownership
      if (ownerId === actorId) return true;
      
      // Check if actor has authority over the owner
      return await this.hasAuthorityOverOwner(actorId, ownerId);
    }

    return false;
  }

  /**
   * Enforce hierarchical access control between actors
   * 
   * @param actorId - ID of the actor requesting access
   * @param targetActorId - ID of the target actor
   * @returns True if access is allowed
   */
  async enforceHierarchicalAccess(actorId: ActorId, targetActorId: ActorId): Promise<boolean> {
    const actor = await this.actorRepository.findById(actorId);
    const targetActor = await this.actorRepository.findById(targetActorId);

    if (!actor || !targetActor) return false;

    // Self-access is always allowed
    if (actorId === targetActorId) return true;

    // Super_Admins can access anyone
    if (actor.role === ActorRole.SUPER_ADMIN) return true;

    // Check hierarchical relationship
    if (!this.isHigherInHierarchy(actor.role, targetActor.role)) return false;

    // Check scope overlap
    return this.hasOverlappingScope(actor, targetActor);
  }

  /**
   * Private helper methods
   */

  private checkRolePermission(
    role: ActorRole,
    permission: Permission,
    resourceType: ResourceType
  ): PermissionResult {
    const rolePermissions = this.getRolePermissions(role);
    const resourcePermissions = rolePermissions[resourceType] || [];

    if (resourcePermissions.includes(permission)) {
      return {
        granted: true,
        reason: `Role ${role} has ${permission} permission on ${resourceType}`
      };
    }

    return {
      granted: false,
      reason: `Role ${role} does not have ${permission} permission on ${resourceType}`
    };
  }

  private async checkScopePermission(actor: Actor, check: PermissionCheck): Promise<PermissionResult> {
    switch (check.resourceType) {
      case ResourceType.ACTOR:
        return await this.checkActorScopePermission(actor, check.resourceId!);
      
      case ResourceType.BRANCH:
        return await this.checkBranchScopePermission(actor, check.resourceId!);
      
      case ResourceType.DEPARTMENT:
        return await this.checkDepartmentScopePermission(actor, check.resourceId!);
      
      case ResourceType.ATTENDANCE_RECORD:
        return await this.checkAttendanceScopePermission(actor, check.resourceId!);
      
      default:
        return {
          granted: true,
          reason: 'No scope restrictions for this resource type'
        };
    }
  }

  private async checkActorScopePermission(actor: Actor, targetActorId: ActorId): Promise<PermissionResult> {
    const hasAccess = await this.enforceHierarchicalAccess(actor.id, targetActorId);
    
    return {
      granted: hasAccess,
      reason: hasAccess ? 'Actor within scope' : 'Actor outside scope'
    };
  }

  private async checkBranchScopePermission(actor: Actor, branchId: BranchId): Promise<PermissionResult> {
    // Super_Admins can access all branches
    if (actor.role === ActorRole.SUPER_ADMIN) {
      return { granted: true, reason: 'Super_Admin has access to all branches' };
    }

    // Admins can access their assigned branches
    if (actor.role === ActorRole.ADMIN) {
      const hasAccess = actor.assignedBranches.includes(branchId);
      return {
        granted: hasAccess,
        reason: hasAccess ? 'Branch within assigned scope' : 'Branch outside assigned scope'
      };
    }

    return {
      granted: false,
      reason: 'Insufficient role for branch access'
    };
  }

  private async checkDepartmentScopePermission(actor: Actor, departmentId: DepartmentId): Promise<PermissionResult> {
    // Super_Admins can access all departments
    if (actor.role === ActorRole.SUPER_ADMIN) {
      return { granted: true, reason: 'Super_Admin has access to all departments' };
    }

    // Admins can access departments in their assigned branches
    if (actor.role === ActorRole.ADMIN) {
      const query = `
        SELECT d.id FROM departments d
        WHERE d.id = $1 AND d.branch_id = ANY($2)
      `;
      const result = await this.db.query(query, [departmentId, actor.assignedBranches]);
      const hasAccess = result.rows.length > 0;
      
      return {
        granted: hasAccess,
        reason: hasAccess ? 'Department within branch scope' : 'Department outside branch scope'
      };
    }

    // Leaders can access their assigned departments
    if (actor.role === ActorRole.LEADER) {
      const hasAccess = actor.assignedDepartments.includes(departmentId);
      return {
        granted: hasAccess,
        reason: hasAccess ? 'Department within leadership scope' : 'Department outside leadership scope'
      };
    }

    return {
      granted: false,
      reason: 'Insufficient role for department access'
    };
  }

  private async checkAttendanceScopePermission(actor: Actor, attendanceId: EntityId): Promise<PermissionResult> {
    // Ushers can only access attendance records they created or in their assigned areas
    if (actor.role === ActorRole.USHER) {
      const query = `
        SELECT ar.id FROM attendance_records ar
        JOIN events e ON ar.event_id = e.id
        WHERE ar.id = $1 AND (ar.recorded_by = $2 OR e.branch_id = ANY($3))
      `;
      const result = await this.db.query(query, [attendanceId, actor.id, actor.assignedBranches]);
      const hasAccess = result.rows.length > 0;
      
      return {
        granted: hasAccess,
        reason: hasAccess ? 'Attendance record within scope' : 'Attendance record outside scope'
      };
    }

    return {
      granted: true,
      reason: 'No scope restrictions for this role'
    };
  }

  private getRolePermissions(role: ActorRole): Record<ResourceType, Permission[]> {
    const permissions: Record<ActorRole, Record<ResourceType, Permission[]>> = {
      [ActorRole.SUPER_ADMIN]: {
        [ResourceType.ACTOR]: [Permission.CREATE, Permission.READ, Permission.UPDATE, Permission.DELETE, Permission.ASSIGN_ROLE, Permission.SUSPEND],
        [ResourceType.BRANCH]: [Permission.CREATE, Permission.READ, Permission.UPDATE, Permission.DELETE],
        [ResourceType.DEPARTMENT]: [Permission.CREATE, Permission.READ, Permission.UPDATE, Permission.DELETE],
        [ResourceType.SECTION]: [Permission.CREATE, Permission.READ, Permission.UPDATE, Permission.DELETE],
        [ResourceType.HOMECELL]: [Permission.CREATE, Permission.READ, Permission.UPDATE, Permission.DELETE],
        [ResourceType.ATTENDANCE_RECORD]: [Permission.CREATE, Permission.READ, Permission.UPDATE, Permission.DELETE, Permission.MANAGE_ATTENDANCE],
        [ResourceType.REPORT]: [Permission.CREATE, Permission.READ, Permission.VIEW_REPORTS],
        [ResourceType.ANNOUNCEMENT]: [Permission.CREATE, Permission.READ, Permission.UPDATE, Permission.DELETE]
      },
      [ActorRole.ADMIN]: {
        [ResourceType.ACTOR]: [Permission.CREATE, Permission.READ, Permission.UPDATE, Permission.ASSIGN_ROLE, Permission.SUSPEND],
        [ResourceType.BRANCH]: [Permission.READ, Permission.UPDATE],
        [ResourceType.DEPARTMENT]: [Permission.CREATE, Permission.READ, Permission.UPDATE, Permission.DELETE],
        [ResourceType.SECTION]: [Permission.CREATE, Permission.READ, Permission.UPDATE, Permission.DELETE],
        [ResourceType.HOMECELL]: [Permission.CREATE, Permission.READ, Permission.UPDATE, Permission.DELETE],
        [ResourceType.ATTENDANCE_RECORD]: [Permission.READ, Permission.VIEW_REPORTS],
        [ResourceType.REPORT]: [Permission.CREATE, Permission.READ, Permission.VIEW_REPORTS],
        [ResourceType.ANNOUNCEMENT]: [Permission.CREATE, Permission.READ, Permission.UPDATE, Permission.DELETE]
      },
      [ActorRole.LEADER]: {
        [ResourceType.ACTOR]: [Permission.CREATE, Permission.READ, Permission.UPDATE],
        [ResourceType.BRANCH]: [Permission.READ],
        [ResourceType.DEPARTMENT]: [Permission.READ, Permission.UPDATE],
        [ResourceType.SECTION]: [Permission.CREATE, Permission.READ, Permission.UPDATE, Permission.DELETE],
        [ResourceType.HOMECELL]: [Permission.CREATE, Permission.READ, Permission.UPDATE, Permission.DELETE],
        [ResourceType.ATTENDANCE_RECORD]: [Permission.READ, Permission.VIEW_REPORTS],
        [ResourceType.REPORT]: [Permission.READ, Permission.VIEW_REPORTS],
        [ResourceType.ANNOUNCEMENT]: [Permission.CREATE, Permission.READ]
      },
      [ActorRole.USHER]: {
        [ResourceType.ACTOR]: [Permission.READ],
        [ResourceType.BRANCH]: [Permission.READ],
        [ResourceType.DEPARTMENT]: [Permission.READ],
        [ResourceType.SECTION]: [Permission.READ],
        [ResourceType.HOMECELL]: [Permission.READ],
        [ResourceType.ATTENDANCE_RECORD]: [Permission.CREATE, Permission.READ, Permission.UPDATE, Permission.MANAGE_ATTENDANCE],
        [ResourceType.REPORT]: [],
        [ResourceType.ANNOUNCEMENT]: [Permission.READ]
      },
      [ActorRole.MEMBER]: {
        [ResourceType.ACTOR]: [Permission.READ], // Own profile only
        [ResourceType.BRANCH]: [Permission.READ],
        [ResourceType.DEPARTMENT]: [Permission.READ],
        [ResourceType.SECTION]: [Permission.READ],
        [ResourceType.HOMECELL]: [Permission.READ],
        [ResourceType.ATTENDANCE_RECORD]: [Permission.READ], // Own records only
        [ResourceType.REPORT]: [],
        [ResourceType.ANNOUNCEMENT]: [Permission.READ]
      },
      [ActorRole.SYSTEM]: {
        [ResourceType.ACTOR]: [Permission.CREATE, Permission.READ, Permission.UPDATE],
        [ResourceType.BRANCH]: [Permission.CREATE, Permission.READ, Permission.UPDATE],
        [ResourceType.DEPARTMENT]: [Permission.CREATE, Permission.READ, Permission.UPDATE],
        [ResourceType.SECTION]: [Permission.CREATE, Permission.READ, Permission.UPDATE],
        [ResourceType.HOMECELL]: [Permission.CREATE, Permission.READ, Permission.UPDATE],
        [ResourceType.ATTENDANCE_RECORD]: [Permission.CREATE, Permission.READ, Permission.UPDATE],
        [ResourceType.REPORT]: [Permission.CREATE, Permission.READ],
        [ResourceType.ANNOUNCEMENT]: [Permission.CREATE, Permission.READ]
      }
    };

    return permissions[role] || {};
  }

  private getSuperAdminVisibility(filter: DataVisibilityFilter): { whereClause: string; parameters: any[] } {
    // Super_Admins can see everything
    return {
      whereClause: '1 = 1',
      parameters: []
    };
  }

  private getAdminVisibility(actor: Actor, filter: DataVisibilityFilter): { whereClause: string; parameters: any[] } {
    switch (filter.dataType) {
      case ResourceType.ACTOR:
        return {
          whereClause: 'assigned_branches && $1 OR assigned_departments && $2',
          parameters: [actor.assignedBranches, actor.assignedDepartments]
        };
      
      case ResourceType.DEPARTMENT:
        return {
          whereClause: 'branch_id = ANY($1)',
          parameters: [actor.assignedBranches]
        };
      
      default:
        return {
          whereClause: '1 = 1',
          parameters: []
        };
    }
  }

  private getLeaderVisibility(actor: Actor, filter: DataVisibilityFilter): { whereClause: string; parameters: any[] } {
    switch (filter.dataType) {
      case ResourceType.ACTOR:
        return {
          whereClause: 'assigned_departments && $1',
          parameters: [actor.assignedDepartments]
        };
      
      default:
        return {
          whereClause: 'id = $1', // Own data only
          parameters: [actor.id]
        };
    }
  }

  private getUsherVisibility(actor: Actor, filter: DataVisibilityFilter): { whereClause: string; parameters: any[] } {
    switch (filter.dataType) {
      case ResourceType.ATTENDANCE_RECORD:
        return {
          whereClause: 'recorded_by = $1',
          parameters: [actor.id]
        };
      
      default:
        return {
          whereClause: 'id = $1', // Own data only
          parameters: [actor.id]
        };
    }
  }

  private getMemberVisibility(actor: Actor, filter: DataVisibilityFilter): { whereClause: string; parameters: any[] } {
    // Members can only see their own data
    return {
      whereClause: 'id = $1',
      parameters: [actor.id]
    };
  }

  private async hasAuthorityOverOwner(actorId: ActorId, ownerId: ActorId): Promise<boolean> {
    return await this.enforceHierarchicalAccess(actorId, ownerId);
  }

  private isHigherInHierarchy(role1: ActorRole, role2: ActorRole): boolean {
    const hierarchy = [
      ActorRole.SUPER_ADMIN,
      ActorRole.ADMIN,
      ActorRole.LEADER,
      ActorRole.USHER,
      ActorRole.MEMBER
    ];

    const index1 = hierarchy.indexOf(role1);
    const index2 = hierarchy.indexOf(role2);

    return index1 < index2;
  }

  private hasOverlappingScope(actor1: Actor, actor2: Actor): boolean {
    const branchOverlap = actor1.assignedBranches.some(branch => 
      actor2.assignedBranches.includes(branch)
    );
    
    const departmentOverlap = actor1.assignedDepartments.some(dept => 
      actor2.assignedDepartments.includes(dept)
    );

    return branchOverlap || departmentOverlap;
  }
}