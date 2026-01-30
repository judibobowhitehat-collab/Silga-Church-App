import { Pool } from 'pg';
import { v4 as uuidv4 } from 'uuid';
import {
  ActorId,
  ActorRole,
  BranchId,
  DepartmentId,
  EventId,
  ReportSnapshot
} from '../types';
import { ActorRepository } from '../repositories/ActorRepository';
import { AuditService } from './AuditService';
import { DataOwnershipService } from './DataOwnershipService';
import { AuthorizationService, Permission, ResourceType } from './AuthorizationService';

export interface AttendanceReport {
  totalMembers: number;
  presentCount: number;
  absentCount: number;
  lateCount: number;
  excusedCount: number;
  attendanceRate: number;
  eventDetails: {
    id: string;
    name: string;
    date: Date;
    branchName: string;
  };
}

export interface MemberEngagementReport {
  memberId: ActorId;
  memberName: string;
  totalEvents: number;
  attendedEvents: number;
  attendanceRate: number;
  lastAttendance: Date | null;
  averageStatus: string;
}

export interface BranchAnalyticsReport {
  branchId: BranchId;
  branchName: string;
  totalMembers: number;
  activeMembers: number;
  averageAttendanceRate: number;
  totalEvents: number;
  departmentCount: number;
  homecellCount: number;
  trends: {
    period: string;
    attendanceRate: number;
  }[];
}

export interface ReportResult<T> {
  success: boolean;
  data?: T;
  message: string;
  reportSnapshot?: ReportSnapshot;
}

/**
 * Reporting Service
 * 
 * Generates analytics and reports with proper authority scoping.
 * Ensures actors can only access reports within their authority scope.
 */
export class ReportingService {
  constructor(
    private readonly db: Pool,
    private readonly actorRepository: ActorRepository,
    private readonly auditService: AuditService,
    private readonly dataOwnershipService: DataOwnershipService,
    private readonly authorizationService: AuthorizationService
  ) {}

  /**
   * Generate attendance report for an event
   * 
   * @param eventId - Event ID
   * @param requestedBy - Actor requesting the report
   * @returns Attendance report
   */
  async generateAttendanceReport(eventId: EventId, requestedBy: ActorId): Promise<ReportResult<AttendanceReport>> {
    try {
      // Check permissions
      const permission = await this.authorizationService.checkPermission({
        actorId: requestedBy,
        resourceType: ResourceType.REPORT,
        permission: Permission.VIEW_REPORTS
      });

      if (!permission.granted) {
        return {
          success: false,
          message: permission.reason
        };
      }

      // Get event details and validate access
      const eventQuery = `
        SELECT e.*, b.name as branch_name
        FROM events e
        JOIN branches b ON e.branch_id = b.id
        WHERE e.id = $1
      `;
      const eventResult = await this.db.query(eventQuery, [eventId]);
      
      if (eventResult.rows.length === 0) {
        return {
          success: false,
          message: 'Event not found'
        };
      }

      const event = eventResult.rows[0];

      // Check if requester has authority over the event's branch
      const branchPermission = await this.authorizationService.checkPermission({
        actorId: requestedBy,
        resourceType: ResourceType.BRANCH,
        resourceId: event.branch_id,
        permission: Permission.READ
      });

      if (!branchPermission.granted) {
        return {
          success: false,
          message: 'No authority to view reports for this event'
        };
      }

      // Get attendance statistics
      const attendanceQuery = `
        SELECT 
          COUNT(*) as total_records,
          COUNT(CASE WHEN status = 'present' THEN 1 END) as present_count,
          COUNT(CASE WHEN status = 'absent' THEN 1 END) as absent_count,
          COUNT(CASE WHEN status = 'late' THEN 1 END) as late_count,
          COUNT(CASE WHEN status = 'excused' THEN 1 END) as excused_count
        FROM attendance_records
        WHERE event_id = $1
      `;
      const attendanceResult = await this.db.query(attendanceQuery, [eventId]);
      const stats = attendanceResult.rows[0];

      // Get total member count for the branch
      const memberCountQuery = `
        SELECT COUNT(DISTINCT a.id) as total_members
        FROM actors a
        WHERE a.role = $3 
          AND a.is_active = true
          AND (a.assigned_branches @> ARRAY[$1] OR $2 = $4)
      `;
      const memberCountResult = await this.db.query(memberCountQuery, [event.branch_id, requestedBy, ActorRole.MEMBER, ActorRole.SUPER_ADMIN]);
      const totalMembers = parseInt(memberCountResult.rows[0].total_members);

      const presentCount = parseInt(stats.present_count);
      const absentCount = parseInt(stats.absent_count);
      const lateCount = parseInt(stats.late_count);
      const excusedCount = parseInt(stats.excused_count);
      
      const attendanceRate = totalMembers > 0 ? (presentCount + lateCount) / totalMembers * 100 : 0;

      const report: AttendanceReport = {
        totalMembers,
        presentCount,
        absentCount,
        lateCount,
        excusedCount,
        attendanceRate: Math.round(attendanceRate * 100) / 100,
        eventDetails: {
          id: event.id,
          name: event.name,
          date: event.start_time,
          branchName: event.branch_name
        }
      };

      // Create report snapshot
      const snapshot = await this.createReportSnapshot(
        'attendance_report',
        report,
        requestedBy
      );

      return {
        success: true,
        data: report,
        message: 'Attendance report generated successfully',
        reportSnapshot: snapshot
      };

    } catch (error) {
      console.error('Error generating attendance report:', error);
      return {
        success: false,
        message: 'Internal error generating attendance report'
      };
    }
  }

  /**
   * Generate member engagement report
   * 
   * @param memberId - Member ID (optional, if not provided, generates for all accessible members)
   * @param requestedBy - Actor requesting the report
   * @returns Member engagement report
   */
  async generateMemberEngagementReport(
    memberId: ActorId | null,
    requestedBy: ActorId
  ): Promise<ReportResult<MemberEngagementReport[]>> {
    try {
      // Check permissions
      const permission = await this.authorizationService.checkPermission({
        actorId: requestedBy,
        resourceType: ResourceType.REPORT,
        permission: Permission.VIEW_REPORTS
      });

      if (!permission.granted) {
        return {
          success: false,
          message: permission.reason
        };
      }

      const requester = await this.actorRepository.findById(requestedBy);
      if (!requester) {
        return {
          success: false,
          message: 'Requester not found'
        };
      }

      // Build member filter based on authority
      let memberFilter = '';
      const queryParams: any[] = [];
      let paramIndex = 1;

      if (memberId) {
        // Check if requester has authority over specific member
        const hasAccess = await this.authorizationService.enforceHierarchicalAccess(requestedBy, memberId);
        if (!hasAccess) {
          return {
            success: false,
            message: 'No authority to view this member\'s engagement report'
          };
        }
        memberFilter = `AND a.id = $${paramIndex++}`;
        queryParams.push(memberId);
      } else {
        // Filter members based on requester's authority scope
        if (requester.role === ActorRole.ADMIN) {
          memberFilter = `AND a.assigned_branches && $${paramIndex++}`;
          queryParams.push(requester.assignedBranches);
        } else if (requester.role === ActorRole.LEADER) {
          memberFilter = `AND a.assigned_departments && $${paramIndex++}`;
          queryParams.push(requester.assignedDepartments);
        }
        // Super_Admin can see all members (no additional filter)
      }

      // Get member engagement data
      const engagementQuery = `
        SELECT 
          a.id as member_id,
          a.username as member_name,
          COUNT(DISTINCT e.id) as total_events,
          COUNT(DISTINCT ar.id) as attended_events,
          MAX(ar.timestamp) as last_attendance,
          MODE() WITHIN GROUP (ORDER BY ar.status) as average_status
        FROM actors a
        LEFT JOIN attendance_records ar ON a.id = ar.member_id
        LEFT JOIN events e ON ar.event_id = e.id
        WHERE a.role = $1 AND a.is_active = true ${memberFilter}
        GROUP BY a.id, a.username
        ORDER BY a.username
      `;

      const result = await this.db.query(engagementQuery, [ActorRole.MEMBER, ...queryParams]);
      
      const engagementReports: MemberEngagementReport[] = result.rows.map(row => {
        const totalEvents = parseInt(row.total_events) || 0;
        const attendedEvents = parseInt(row.attended_events) || 0;
        const attendanceRate = totalEvents > 0 ? (attendedEvents / totalEvents) * 100 : 0;

        return {
          memberId: row.member_id,
          memberName: row.member_name,
          totalEvents,
          attendedEvents,
          attendanceRate: Math.round(attendanceRate * 100) / 100,
          lastAttendance: row.last_attendance,
          averageStatus: row.average_status || 'absent'
        };
      });

      // Create report snapshot
      const snapshot = await this.createReportSnapshot(
        'member_engagement_report',
        engagementReports,
        requestedBy
      );

      return {
        success: true,
        data: engagementReports,
        message: 'Member engagement report generated successfully',
        reportSnapshot: snapshot
      };

    } catch (error) {
      console.error('Error generating member engagement report:', error);
      return {
        success: false,
        message: 'Internal error generating member engagement report'
      };
    }
  }

  /**
   * Generate branch analytics report
   * 
   * @param branchId - Branch ID (optional, if not provided, generates for all accessible branches)
   * @param requestedBy - Actor requesting the report
   * @returns Branch analytics report
   */
  async generateBranchAnalyticsReport(
    branchId: BranchId | null,
    requestedBy: ActorId
  ): Promise<ReportResult<BranchAnalyticsReport[]>> {
    try {
      // Check permissions
      const permission = await this.authorizationService.checkPermission({
        actorId: requestedBy,
        resourceType: ResourceType.REPORT,
        permission: Permission.VIEW_REPORTS
      });

      if (!permission.granted) {
        return {
          success: false,
          message: permission.reason
        };
      }

      const requester = await this.actorRepository.findById(requestedBy);
      if (!requester) {
        return {
          success: false,
          message: 'Requester not found'
        };
      }

      // Build branch filter based on authority
      let branchFilter = '';
      const queryParams: any[] = [];
      let paramIndex = 1;

      if (branchId) {
        // Check if requester has authority over specific branch
        const branchPermission = await this.authorizationService.checkPermission({
          actorId: requestedBy,
          resourceType: ResourceType.BRANCH,
          resourceId: branchId,
          permission: Permission.READ
        });

        if (!branchPermission.granted) {
          return {
            success: false,
            message: 'No authority to view this branch\'s analytics'
          };
        }
        branchFilter = `WHERE b.id = $${paramIndex++}`;
        queryParams.push(branchId);
      } else {
        // Filter branches based on requester's authority scope
        if (requester.role === ActorRole.ADMIN) {
          branchFilter = `WHERE b.id = ANY($${paramIndex++})`;
          queryParams.push(requester.assignedBranches);
        }
        // Super_Admin can see all branches (no filter)
      }

      // Get branch analytics data
      const analyticsQuery = `
        SELECT 
          b.id as branch_id,
          b.name as branch_name,
          COUNT(DISTINCT CASE WHEN a.role = $${paramIndex++} AND a.is_active = true THEN a.id END) as total_members,
          COUNT(DISTINCT CASE WHEN a.role = $${paramIndex++} AND a.is_active = true AND ar.id IS NOT NULL THEN a.id END) as active_members,
          COUNT(DISTINCT d.id) as department_count,
          COUNT(DISTINCT h.id) as homecell_count,
          COUNT(DISTINCT e.id) as total_events
        FROM branches b
        LEFT JOIN departments d ON b.id = d.branch_id
        LEFT JOIN homecells h ON b.id = h.branch_id
        LEFT JOIN events e ON b.id = e.branch_id
        LEFT JOIN actors a ON a.assigned_branches @> ARRAY[b.id]
        LEFT JOIN attendance_records ar ON a.id = ar.member_id AND ar.timestamp >= NOW() - INTERVAL '30 days'
        ${branchFilter}
        GROUP BY b.id, b.name
        ORDER BY b.name
      `;

      // Add ActorRole.MEMBER parameters
      queryParams.unshift(ActorRole.MEMBER, ActorRole.MEMBER);

      const result = await this.db.query(analyticsQuery, queryParams);
      
      const analyticsReports: BranchAnalyticsReport[] = [];

      for (const row of result.rows) {
        const totalMembers = parseInt(row.total_members) || 0;
        const activeMembers = parseInt(row.active_members) || 0;
        
        // Calculate average attendance rate for the branch
        const attendanceQuery = `
          SELECT AVG(
            CASE 
              WHEN ar.status IN ('present', 'late') THEN 1.0 
              ELSE 0.0 
            END
          ) * 100 as avg_attendance_rate
          FROM attendance_records ar
          JOIN events e ON ar.event_id = e.id
          WHERE e.branch_id = $1
            AND ar.timestamp >= NOW() - INTERVAL '90 days'
        `;
        
        const attendanceResult = await this.db.query(attendanceQuery, [row.branch_id]);
        const averageAttendanceRate = parseFloat(attendanceResult.rows[0]?.avg_attendance_rate) || 0;

        // Get trends data (simplified - last 4 weeks)
        const trendsQuery = `
          SELECT 
            DATE_TRUNC('week', ar.timestamp) as week,
            AVG(
              CASE 
                WHEN ar.status IN ('present', 'late') THEN 1.0 
                ELSE 0.0 
              END
            ) * 100 as attendance_rate
          FROM attendance_records ar
          JOIN events e ON ar.event_id = e.id
          WHERE e.branch_id = $1
            AND ar.timestamp >= NOW() - INTERVAL '4 weeks'
          GROUP BY DATE_TRUNC('week', ar.timestamp)
          ORDER BY week DESC
          LIMIT 4
        `;
        
        const trendsResult = await this.db.query(trendsQuery, [row.branch_id]);
        const trends = trendsResult.rows.map(trendRow => ({
          period: trendRow.week.toISOString().split('T')[0],
          attendanceRate: Math.round(parseFloat(trendRow.attendance_rate) * 100) / 100
        }));

        analyticsReports.push({
          branchId: row.branch_id,
          branchName: row.branch_name,
          totalMembers,
          activeMembers,
          averageAttendanceRate: Math.round(averageAttendanceRate * 100) / 100,
          totalEvents: parseInt(row.total_events) || 0,
          departmentCount: parseInt(row.department_count) || 0,
          homecellCount: parseInt(row.homecell_count) || 0,
          trends
        });
      }

      // Create report snapshot
      const snapshot = await this.createReportSnapshot(
        'branch_analytics_report',
        analyticsReports,
        requestedBy
      );

      return {
        success: true,
        data: analyticsReports,
        message: 'Branch analytics report generated successfully',
        reportSnapshot: snapshot
      };

    } catch (error) {
      console.error('Error generating branch analytics report:', error);
      return {
        success: false,
        message: 'Internal error generating branch analytics report'
      };
    }
  }

  /**
   * Create a report snapshot for audit and tracking purposes
   * 
   * @param reportType - Type of report
   * @param reportData - Report data
   * @param generatedBy - Actor who generated the report
   * @returns Report snapshot
   */
  private async createReportSnapshot(
    reportType: string,
    reportData: any,
    generatedBy: ActorId
  ): Promise<ReportSnapshot> {
    const snapshotId = uuidv4();
    const now = new Date();

    const query = `
      INSERT INTO report_snapshots (id, name, generated_by, generated_at, data, report_type)
      VALUES ($1, $2, $3, $4, $5, $6)
      RETURNING *
    `;

    const values = [
      snapshotId,
      `${reportType}_${now.toISOString().split('T')[0]}`,
      generatedBy,
      now,
      JSON.stringify(reportData),
      reportType
    ];

    const result = await this.db.query(query, values);
    const snapshot = result.rows[0];

    // Assign data ownership to System for automated reports
    const ownerId = generatedBy === 'system' ? '00000000-0000-0000-0000-000000000000' : generatedBy;
    await this.dataOwnershipService.assignOwnership(
      snapshotId,
      'report_snapshots',
      ownerId
    );

    // Log report generation
    await this.auditService.logSimpleMutation(
      generatedBy,
      snapshotId,
      'create',
      null,
      {
        reportType,
        generatedAt: now
      }
    );

    return {
      id: snapshot.id,
      name: snapshot.name,
      generatedBy: snapshot.generated_by,
      generatedAt: snapshot.generated_at,
      data: snapshot.data,
      reportType: snapshot.report_type
    };
  }
}