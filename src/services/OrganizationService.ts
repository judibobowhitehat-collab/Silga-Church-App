import { Pool } from 'pg';
import { v4 as uuidv4 } from 'uuid';
import {
  ActorId,
  ActorRole,
  BranchId,
  DepartmentId,
  SectionId,
  HomecellId,
  Branch,
  Department,
  Section,
  Homecell
} from '../types';
import { ActorRepository } from '../repositories/ActorRepository';
import { AuditService } from './AuditService';
import { DataOwnershipService } from './DataOwnershipService';
import { AuthorizationService, Permission, ResourceType } from './AuthorizationService';

export interface CreateBranchRequest {
  name: string;
  address?: string;
  administratorId: ActorId;
  createdBy: ActorId;
}

export interface CreateDepartmentRequest {
  name: string;
  branchId: BranchId;
  leaderId?: ActorId;
  createdBy: ActorId;
}

export interface CreateSectionRequest {
  name: string;
  departmentId: DepartmentId;
  leaderId?: ActorId;
  createdBy: ActorId;
}

export interface CreateHomecellRequest {
  name: string;
  leaderId: ActorId;
  branchId: BranchId;
  meetingLocation?: string;
  createdBy: ActorId;
}

export interface OrganizationResult<T> {
  success: boolean;
  data?: T;
  message: string;
}

/**
 * Organization Service
 * 
 * Manages organizational structure including branches, departments, sections, and homecells.
 * Maintains hierarchical relationships and validates authority permissions.
 */
export class OrganizationService {
  constructor(
    private readonly db: Pool,
    private readonly actorRepository: ActorRepository,
    private readonly auditService: AuditService,
    private readonly dataOwnershipService: DataOwnershipService,
    private readonly authorizationService: AuthorizationService
  ) {}

  /**
   * Create a new branch
   * 
   * @param request - Branch creation request
   * @returns Branch creation result
   */
  async createBranch(request: CreateBranchRequest): Promise<OrganizationResult<Branch>> {
    try {
      // Check permissions
      const permission = await this.authorizationService.checkPermission({
        actorId: request.createdBy,
        resourceType: ResourceType.BRANCH,
        permission: Permission.CREATE
      });

      if (!permission.granted) {
        return {
          success: false,
          message: permission.reason
        };
      }

      // Validate administrator exists and is an Admin
      const administrator = await this.actorRepository.findById(request.administratorId);
      if (!administrator) {
        return {
          success: false,
          message: 'Administrator not found'
        };
      }

      if (administrator.role !== ActorRole.ADMIN) {
        return {
          success: false,
          message: 'Administrator must have Admin role'
        };
      }

      const branchId = uuidv4();
      const now = new Date();

      // Create branch
      const query = `
        INSERT INTO branches (id, name, address, administrator, created_by, created_at)
        VALUES ($1, $2, $3, $4, $5, $6)
        RETURNING *
      `;

      const values = [
        branchId,
        request.name,
        request.address || null,
        request.administratorId,
        request.createdBy,
        now
      ];

      const result = await this.db.query(query, values);
      const branch = this.mapDatabaseRowToBranch(result.rows[0]);

      // Assign data ownership
      await this.dataOwnershipService.assignOwnership(
        branchId,
        'branches',
        request.createdBy
      );

      // Log creation
      await this.auditService.logSimpleMutation(
        request.createdBy,
        branchId,
        'create',
        null,
        {
          name: branch.name,
          address: branch.address,
          administrator: branch.administrator
        }
      );

      return {
        success: true,
        data: branch,
        message: 'Branch created successfully'
      };

    } catch (error) {
      console.error('Error creating branch:', error);
      return {
        success: false,
        message: 'Internal error creating branch'
      };
    }
  }

  /**
   * Create a new department
   * 
   * @param request - Department creation request
   * @returns Department creation result
   */
  async createDepartment(request: CreateDepartmentRequest): Promise<OrganizationResult<Department>> {
    try {
      // Check permissions
      const permission = await this.authorizationService.checkPermission({
        actorId: request.createdBy,
        resourceType: ResourceType.DEPARTMENT,
        permission: Permission.CREATE
      });

      if (!permission.granted) {
        return {
          success: false,
          message: permission.reason
        };
      }

      // Validate branch exists and creator has authority over it
      const branchPermission = await this.authorizationService.checkPermission({
        actorId: request.createdBy,
        resourceType: ResourceType.BRANCH,
        resourceId: request.branchId,
        permission: Permission.READ
      });

      if (!branchPermission.granted) {
        return {
          success: false,
          message: 'No authority over specified branch'
        };
      }

      // Validate leader if provided
      if (request.leaderId) {
        const leader = await this.actorRepository.findById(request.leaderId);
        if (!leader) {
          return {
            success: false,
            message: 'Leader not found'
          };
        }

        if (leader.role !== ActorRole.LEADER) {
          return {
            success: false,
            message: 'Leader must have Leader role'
          };
        }
      }

      const departmentId = uuidv4();
      const now = new Date();

      // Create department
      const query = `
        INSERT INTO departments (id, name, branch_id, leader, created_by, created_at)
        VALUES ($1, $2, $3, $4, $5, $6)
        RETURNING *
      `;

      const values = [
        departmentId,
        request.name,
        request.branchId,
        request.leaderId || null,
        request.createdBy,
        now
      ];

      const result = await this.db.query(query, values);
      const department = this.mapDatabaseRowToDepartment(result.rows[0]);

      // Assign data ownership
      await this.dataOwnershipService.assignOwnership(
        departmentId,
        'departments',
        request.createdBy
      );

      // Log creation
      await this.auditService.logSimpleMutation(
        request.createdBy,
        departmentId,
        'create',
        null,
        {
          name: department.name,
          branchId: department.branchId,
          leader: department.leader
        }
      );

      return {
        success: true,
        data: department,
        message: 'Department created successfully'
      };

    } catch (error) {
      console.error('Error creating department:', error);
      return {
        success: false,
        message: 'Internal error creating department'
      };
    }
  }

  /**
   * Create a new section
   * 
   * @param request - Section creation request
   * @returns Section creation result
   */
  async createSection(request: CreateSectionRequest): Promise<OrganizationResult<Section>> {
    try {
      // Check permissions
      const permission = await this.authorizationService.checkPermission({
        actorId: request.createdBy,
        resourceType: ResourceType.SECTION,
        permission: Permission.CREATE
      });

      if (!permission.granted) {
        return {
          success: false,
          message: permission.reason
        };
      }

      // Validate department exists and creator has authority over it
      const departmentPermission = await this.authorizationService.checkPermission({
        actorId: request.createdBy,
        resourceType: ResourceType.DEPARTMENT,
        resourceId: request.departmentId,
        permission: Permission.READ
      });

      if (!departmentPermission.granted) {
        return {
          success: false,
          message: 'No authority over specified department'
        };
      }

      const sectionId = uuidv4();
      const now = new Date();

      // Create section
      const query = `
        INSERT INTO sections (id, name, department_id, leader, created_by, created_at)
        VALUES ($1, $2, $3, $4, $5, $6)
        RETURNING *
      `;

      const values = [
        sectionId,
        request.name,
        request.departmentId,
        request.leaderId || null,
        request.createdBy,
        now
      ];

      const result = await this.db.query(query, values);
      const section = this.mapDatabaseRowToSection(result.rows[0]);

      // Assign data ownership
      await this.dataOwnershipService.assignOwnership(
        sectionId,
        'sections',
        request.createdBy
      );

      // Log creation
      await this.auditService.logSimpleMutation(
        request.createdBy,
        sectionId,
        'create',
        null,
        {
          name: section.name,
          departmentId: section.departmentId,
          leader: section.leader
        }
      );

      return {
        success: true,
        data: section,
        message: 'Section created successfully'
      };

    } catch (error) {
      console.error('Error creating section:', error);
      return {
        success: false,
        message: 'Internal error creating section'
      };
    }
  }

  /**
   * Create a new homecell
   * 
   * @param request - Homecell creation request
   * @returns Homecell creation result
   */
  async createHomecell(request: CreateHomecellRequest): Promise<OrganizationResult<Homecell>> {
    try {
      // Check permissions
      const permission = await this.authorizationService.checkPermission({
        actorId: request.createdBy,
        resourceType: ResourceType.HOMECELL,
        permission: Permission.CREATE
      });

      if (!permission.granted) {
        return {
          success: false,
          message: permission.reason
        };
      }

      // Validate leader exists and is a Leader
      const leader = await this.actorRepository.findById(request.leaderId);
      if (!leader) {
        return {
          success: false,
          message: 'Leader not found'
        };
      }

      if (leader.role !== ActorRole.LEADER) {
        return {
          success: false,
          message: 'Leader must have Leader role'
        };
      }

      const homecellId = uuidv4();
      const now = new Date();

      // Create homecell
      const query = `
        INSERT INTO homecells (id, name, leader, branch_id, meeting_location, created_by, created_at)
        VALUES ($1, $2, $3, $4, $5, $6, $7)
        RETURNING *
      `;

      const values = [
        homecellId,
        request.name,
        request.leaderId,
        request.branchId,
        request.meetingLocation || null,
        request.createdBy,
        now
      ];

      const result = await this.db.query(query, values);
      const homecell = this.mapDatabaseRowToHomecell(result.rows[0]);

      // Assign data ownership
      await this.dataOwnershipService.assignOwnership(
        homecellId,
        'homecells',
        request.createdBy
      );

      // Log creation
      await this.auditService.logSimpleMutation(
        request.createdBy,
        homecellId,
        'create',
        null,
        {
          name: homecell.name,
          leader: homecell.leader,
          branchId: homecell.branchId,
          meetingLocation: homecell.meetingLocation
        }
      );

      return {
        success: true,
        data: homecell,
        message: 'Homecell created successfully'
      };

    } catch (error) {
      console.error('Error creating homecell:', error);
      return {
        success: false,
        message: 'Internal error creating homecell'
      };
    }
  }

  /**
   * Get organizational hierarchy for an actor
   * 
   * @param actorId - ID of the requesting actor
   * @returns Hierarchical organization structure
   */
  async getOrganizationalHierarchy(actorId: ActorId): Promise<OrganizationResult<any>> {
    try {
      const actor = await this.actorRepository.findById(actorId);
      if (!actor) {
        return {
          success: false,
          message: 'Actor not found'
        };
      }

      // Get branches the actor can see
      let branchesResult;
      
      if (actor.role === ActorRole.SUPER_ADMIN) {
        // Super_Admins can see all branches
        const branchesQuery = `SELECT b.* FROM branches b`;
        branchesResult = await this.db.query(branchesQuery);
      } else if (actor.role === ActorRole.ADMIN) {
        // Admins can see their assigned branches
        const branchesQuery = `
          SELECT b.* FROM branches b
          WHERE b.administrator = $1 OR b.id = ANY($2)
        `;
        branchesResult = await this.db.query(branchesQuery, [actorId, actor.assignedBranches]);
      } else {
        // Other roles have limited access
        const branchesQuery = `
          SELECT b.* FROM branches b
          WHERE b.id = ANY($1)
        `;
        branchesResult = await this.db.query(branchesQuery, [actor.assignedBranches]);
      }

      const hierarchy = [];

      for (const branchRow of branchesResult.rows) {
        const branch = this.mapDatabaseRowToBranch(branchRow);
        
        // Get departments for this branch
        const departmentsQuery = `
          SELECT d.* FROM departments d
          WHERE d.branch_id = $1
        `;
        const departmentsResult = await this.db.query(departmentsQuery, [branch.id]);
        
        const departments = [];
        for (const deptRow of departmentsResult.rows) {
          const department = this.mapDatabaseRowToDepartment(deptRow);
          
          // Get sections for this department
          const sectionsQuery = `
            SELECT s.* FROM sections s
            WHERE s.department_id = $1
          `;
          const sectionsResult = await this.db.query(sectionsQuery, [department.id]);
          const sections = sectionsResult.rows.map(row => this.mapDatabaseRowToSection(row));
          
          departments.push({
            ...department,
            sections
          });
        }

        // Get homecells for this branch
        const homecellsQuery = `
          SELECT h.* FROM homecells h
          WHERE h.branch_id = $1
        `;
        const homecellsResult = await this.db.query(homecellsQuery, [branch.id]);
        const homecells = homecellsResult.rows.map(row => this.mapDatabaseRowToHomecell(row));

        hierarchy.push({
          ...branch,
          departments,
          homecells
        });
      }

      return {
        success: true,
        data: hierarchy,
        message: 'Organizational hierarchy retrieved successfully'
      };

    } catch (error) {
      console.error('Error getting organizational hierarchy:', error);
      return {
        success: false,
        message: 'Internal error retrieving organizational hierarchy'
      };
    }
  }

  /**
   * Private helper methods for mapping database rows to models
   */

  private mapDatabaseRowToBranch(row: any): Branch {
    return {
      id: row.id,
      name: row.name,
      address: row.address,
      administrator: row.administrator,
      createdBy: row.created_by,
      createdAt: row.created_at,
      departments: []
    };
  }

  private mapDatabaseRowToDepartment(row: any): Department {
    return {
      id: row.id,
      name: row.name,
      branchId: row.branch_id,
      leader: row.leader,
      createdBy: row.created_by,
      createdAt: row.created_at,
      sections: [],
      members: []
    };
  }

  private mapDatabaseRowToSection(row: any): Section {
    return {
      id: row.id,
      name: row.name,
      departmentId: row.department_id,
      leader: row.leader,
      createdBy: row.created_by,
      createdAt: row.created_at,
      members: []
    };
  }

  private mapDatabaseRowToHomecell(row: any): Homecell {
    return {
      id: row.id,
      name: row.name,
      leader: row.leader,
      branchId: row.branch_id,
      meetingLocation: row.meeting_location,
      createdBy: row.created_by,
      createdAt: row.created_at,
      members: []
    };
  }
}