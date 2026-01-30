import { Pool } from 'pg';
import { v4 as uuidv4 } from 'uuid';
import {
  ActorId,
  ActorRole,
  AttendanceRecord,
  AttendanceRecordId,
  Event,
  EventId,
  AttendanceStatus,
  BranchId
} from '../types';
import { ActorRepository } from '../repositories/ActorRepository';
import { AuditService } from './AuditService';
import { DataOwnershipService } from './DataOwnershipService';
import { AuthorizationService, Permission, ResourceType } from './AuthorizationService';

export interface CreateEventRequest {
  name: string;
  branchId: BranchId;
  startTime: Date;
  endTime: Date;
  createdBy: ActorId;
}

export interface RecordAttendanceRequest {
  memberId: ActorId;
  eventId: EventId;
  status: AttendanceStatus;
  seatingAssignment?: string;
  recordedBy: ActorId;
}

export interface AttendanceResult<T> {
  success: boolean;
  data?: T;
  message: string;
}

/**
 * Attendance Service
 * 
 * Manages event creation and attendance recording with proper authority validation.
 * Ensures ushers can only record attendance in their assigned areas.
 */
export class AttendanceService {
  constructor(
    private readonly db: Pool,
    private readonly actorRepository: ActorRepository,
    private readonly auditService: AuditService,
    private readonly dataOwnershipService: DataOwnershipService,
    private readonly authorizationService: AuthorizationService
  ) {}

  /**
   * Create a new event
   * 
   * @param request - Event creation request
   * @returns Event creation result
   */
  async createEvent(request: CreateEventRequest): Promise<AttendanceResult<Event>> {
    try {
      // Check permissions
      const permission = await this.authorizationService.checkPermission({
        actorId: request.createdBy,
        resourceType: ResourceType.BRANCH,
        resourceId: request.branchId,
        permission: Permission.CREATE
      });

      if (!permission.granted) {
        return {
          success: false,
          message: permission.reason
        };
      }

      // Validate event times
      if (request.startTime >= request.endTime) {
        return {
          success: false,
          message: 'Event start time must be before end time'
        };
      }

      const eventId = uuidv4();

      // Create event
      const query = `
        INSERT INTO events (id, name, branch_id, start_time, end_time, created_by, created_at)
        VALUES ($1, $2, $3, $4, $5, $6, NOW())
        RETURNING *
      `;

      const values = [
        eventId,
        request.name,
        request.branchId,
        request.startTime,
        request.endTime,
        request.createdBy
      ];

      const result = await this.db.query(query, values);
      const event = this.mapDatabaseRowToEvent(result.rows[0]);

      // Assign data ownership
      await this.dataOwnershipService.assignOwnership(
        eventId,
        'events',
        request.createdBy
      );

      // Log creation
      await this.auditService.logSimpleMutation(
        request.createdBy,
        eventId,
        'create',
        null,
        {
          name: event.name,
          branchId: event.branchId,
          startTime: event.startTime,
          endTime: event.endTime
        }
      );

      return {
        success: true,
        data: event,
        message: 'Event created successfully'
      };

    } catch (error) {
      console.error('Error creating event:', error);
      return {
        success: false,
        message: 'Internal error creating event'
      };
    }
  }

  /**
   * Record attendance for a member at an event
   * 
   * @param request - Attendance recording request
   * @returns Attendance recording result
   */
  async recordAttendance(request: RecordAttendanceRequest): Promise<AttendanceResult<AttendanceRecord>> {
    try {
      // Check permissions
      const permission = await this.authorizationService.checkPermission({
        actorId: request.recordedBy,
        resourceType: ResourceType.ATTENDANCE_RECORD,
        permission: Permission.CREATE
      });

      if (!permission.granted) {
        return {
          success: false,
          message: permission.reason
        };
      }

      // Validate member exists
      const member = await this.actorRepository.findById(request.memberId);
      if (!member) {
        return {
          success: false,
          message: 'Member not found'
        };
      }

      // Validate event exists and recorder has authority over it
      const event = await this.getEvent(request.eventId);
      if (!event) {
        return {
          success: false,
          message: 'Event not found'
        };
      }

      // Check if recorder has authority over the event's branch
      const recorder = await this.actorRepository.findById(request.recordedBy);
      if (!recorder) {
        return {
          success: false,
          message: 'Recorder not found'
        };
      }

      if (!this.hasAuthorityOverEvent(recorder, event)) {
        return {
          success: false,
          message: 'No authority to record attendance for this event'
        };
      }

      // Check for existing attendance record
      const existingRecord = await this.getExistingAttendanceRecord(request.memberId, request.eventId);
      if (existingRecord) {
        return {
          success: false,
          message: 'Attendance already recorded for this member at this event'
        };
      }

      const attendanceId = uuidv4();

      // Record attendance
      const query = `
        INSERT INTO attendance_records (
          id, member_id, event_id, timestamp, location, recorded_by, 
          seating_assignment, status
        )
        VALUES ($1, $2, $3, NOW(), $4, $5, $6, $7)
        RETURNING *
      `;

      const values = [
        attendanceId,
        request.memberId,
        request.eventId,
        event.name, // Using event name as location for now
        request.recordedBy,
        request.seatingAssignment || null,
        request.status
      ];

      const result = await this.db.query(query, values);
      const attendanceRecord = this.mapDatabaseRowToAttendanceRecord(result.rows[0]);

      // Assign data ownership
      await this.dataOwnershipService.assignOwnership(
        attendanceId,
        'attendance_records',
        request.recordedBy
      );

      // Log attendance recording
      await this.auditService.logSimpleMutation(
        request.recordedBy,
        attendanceId,
        'create',
        null,
        {
          memberId: request.memberId,
          eventId: request.eventId,
          status: request.status,
          seatingAssignment: request.seatingAssignment
        }
      );

      return {
        success: true,
        data: attendanceRecord,
        message: 'Attendance recorded successfully'
      };

    } catch (error) {
      console.error('Error recording attendance:', error);
      return {
        success: false,
        message: 'Internal error recording attendance'
      };
    }
  }

  /**
   * Update seating assignment for an attendance record
   * 
   * @param attendanceId - Attendance record ID
   * @param seatingAssignment - New seating assignment
   * @param updatedBy - Actor making the update
   * @returns Update result
   */
  async updateSeatingAssignment(
    attendanceId: AttendanceRecordId,
    seatingAssignment: string,
    updatedBy: ActorId
  ): Promise<AttendanceResult<AttendanceRecord>> {
    try {
      // Check permissions
      const permission = await this.authorizationService.checkPermission({
        actorId: updatedBy,
        resourceType: ResourceType.ATTENDANCE_RECORD,
        resourceId: attendanceId,
        permission: Permission.UPDATE
      });

      if (!permission.granted) {
        return {
          success: false,
          message: permission.reason
        };
      }

      // Get existing record
      const existingRecord = await this.getAttendanceRecord(attendanceId);
      if (!existingRecord) {
        return {
          success: false,
          message: 'Attendance record not found'
        };
      }

      // Update seating assignment
      const query = `
        UPDATE attendance_records 
        SET seating_assignment = $1
        WHERE id = $2
        RETURNING *
      `;

      const result = await this.db.query(query, [seatingAssignment, attendanceId]);
      const updatedRecord = this.mapDatabaseRowToAttendanceRecord(result.rows[0]);

      // Log the update
      await this.auditService.logSimpleMutation(
        updatedBy,
        attendanceId,
        'update',
        { seatingAssignment: existingRecord.seatingAssignment },
        { seatingAssignment }
      );

      return {
        success: true,
        data: updatedRecord,
        message: 'Seating assignment updated successfully'
      };

    } catch (error) {
      console.error('Error updating seating assignment:', error);
      return {
        success: false,
        message: 'Internal error updating seating assignment'
      };
    }
  }

  /**
   * Get attendance records for an event
   * 
   * @param eventId - Event ID
   * @param requestedBy - Actor requesting the data
   * @returns Attendance records
   */
  async getEventAttendance(eventId: EventId, requestedBy: ActorId): Promise<AttendanceResult<AttendanceRecord[]>> {
    try {
      // Check permissions
      const permission = await this.authorizationService.checkPermission({
        actorId: requestedBy,
        resourceType: ResourceType.ATTENDANCE_RECORD,
        permission: Permission.READ
      });

      if (!permission.granted) {
        return {
          success: false,
          message: permission.reason
        };
      }

      // Get attendance records with visibility filtering
      const visibilityFilter = await this.authorizationService.getDataVisibilityFilter({
        actorId: requestedBy,
        dataType: ResourceType.ATTENDANCE_RECORD,
        filters: { eventId }
      });

      const query = `
        SELECT ar.* FROM attendance_records ar
        WHERE ar.event_id = $1 AND (${visibilityFilter.whereClause})
        ORDER BY ar.timestamp DESC
      `;

      const params = [eventId, ...visibilityFilter.parameters];
      const result = await this.db.query(query, params);
      
      const attendanceRecords = result.rows.map(row => 
        this.mapDatabaseRowToAttendanceRecord(row)
      );

      return {
        success: true,
        data: attendanceRecords,
        message: 'Attendance records retrieved successfully'
      };

    } catch (error) {
      console.error('Error getting event attendance:', error);
      return {
        success: false,
        message: 'Internal error retrieving attendance records'
      };
    }
  }

  /**
   * Get attendance history for a member
   * 
   * @param memberId - Member ID
   * @param requestedBy - Actor requesting the data
   * @returns Member attendance history
   */
  async getMemberAttendanceHistory(
    memberId: ActorId, 
    requestedBy: ActorId
  ): Promise<AttendanceResult<AttendanceRecord[]>> {
    try {
      // Check if requester can view this member's data
      const hasAccess = await this.authorizationService.enforceHierarchicalAccess(requestedBy, memberId);
      if (!hasAccess) {
        return {
          success: false,
          message: 'No authority to view this member\'s attendance history'
        };
      }

      const query = `
        SELECT ar.*, e.name as event_name, e.start_time as event_start_time
        FROM attendance_records ar
        JOIN events e ON ar.event_id = e.id
        WHERE ar.member_id = $1
        ORDER BY e.start_time DESC
      `;

      const result = await this.db.query(query, [memberId]);
      
      const attendanceRecords = result.rows.map(row => ({
        ...this.mapDatabaseRowToAttendanceRecord(row),
        eventName: row.event_name,
        eventStartTime: row.event_start_time
      }));

      return {
        success: true,
        data: attendanceRecords,
        message: 'Member attendance history retrieved successfully'
      };

    } catch (error) {
      console.error('Error getting member attendance history:', error);
      return {
        success: false,
        message: 'Internal error retrieving attendance history'
      };
    }
  }

  /**
   * Private helper methods
   */

  private async getEvent(eventId: EventId): Promise<Event | null> {
    const query = 'SELECT * FROM events WHERE id = $1';
    const result = await this.db.query(query, [eventId]);
    
    if (result.rows.length === 0) {
      return null;
    }

    return this.mapDatabaseRowToEvent(result.rows[0]);
  }

  private async getAttendanceRecord(attendanceId: AttendanceRecordId): Promise<AttendanceRecord | null> {
    const query = 'SELECT * FROM attendance_records WHERE id = $1';
    const result = await this.db.query(query, [attendanceId]);
    
    if (result.rows.length === 0) {
      return null;
    }

    return this.mapDatabaseRowToAttendanceRecord(result.rows[0]);
  }

  private async getExistingAttendanceRecord(memberId: ActorId, eventId: EventId): Promise<AttendanceRecord | null> {
    const query = 'SELECT * FROM attendance_records WHERE member_id = $1 AND event_id = $2';
    const result = await this.db.query(query, [memberId, eventId]);
    
    if (result.rows.length === 0) {
      return null;
    }

    return this.mapDatabaseRowToAttendanceRecord(result.rows[0]);
  }

  private hasAuthorityOverEvent(actor: any, event: Event): boolean {
    // Super_Admins can record attendance for any event
    if (actor.role === ActorRole.SUPER_ADMIN) {
      return true;
    }

    // Admins can record attendance for events in their assigned branches
    if (actor.role === ActorRole.ADMIN) {
      return actor.assignedBranches.includes(event.branchId);
    }

    // Ushers can record attendance for events in their assigned branches
    if (actor.role === ActorRole.USHER) {
      return actor.assignedBranches.includes(event.branchId);
    }

    return false;
  }

  private mapDatabaseRowToEvent(row: any): Event {
    return {
      id: row.id,
      name: row.name,
      branchId: row.branch_id,
      startTime: row.start_time,
      endTime: row.end_time,
      createdBy: row.created_by,
      attendanceRecords: []
    };
  }

  private mapDatabaseRowToAttendanceRecord(row: any): AttendanceRecord {
    return {
      id: row.id,
      memberId: row.member_id,
      eventId: row.event_id,
      timestamp: row.timestamp,
      location: row.location,
      recordedBy: row.recorded_by,
      seatingAssignment: row.seating_assignment,
      status: row.status as AttendanceStatus
    };
  }
}