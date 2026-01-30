// Model interfaces for the Church Management System

import {
  ActorId,
  BranchId,
  DepartmentId,
  SectionId,
  HomecellId,
  EventId,
  AttendanceRecordId,
  AuditEntryId,
  SuspensionRecordId,
  EntityId,
  SessionId,
  Timestamp,
  JSON,
  ActorRole,
  LeadershipType,
  AttendanceStatus,
  AuditAction,
  DataType,
  AccessType,
  MutationType,
  AnomalyType,
  ReportType,
  NotificationType
} from './index';

// Core Actor model with hierarchical authority
export interface Actor {
  readonly id: ActorId;
  readonly username: string;
  readonly email: string;
  readonly role: ActorRole;
  readonly createdBy: ActorId;
  readonly createdAt: Timestamp;
  readonly lastLogin: Timestamp | null;
  readonly isActive: boolean;
  readonly passwordHash: string;
  readonly suspensionRecord: SuspensionRecord | null;
  readonly assignedBranches: BranchId[];
  readonly assignedDepartments: DepartmentId[];
  readonly leadershipType: LeadershipType | null;
}

// Actor creation data for new user registration
export interface ActorCreationData {
  readonly username: string;
  readonly email: string;
  readonly password: string;
  readonly role: ActorRole;
  readonly assignedBranches?: BranchId[];
  readonly assignedDepartments?: DepartmentId[];
  readonly leadershipType?: LeadershipType;
}

// Authentication credentials
export interface Credentials {
  readonly username: string;
  readonly password: string;
}

// Authentication result
export interface AuthResult {
  readonly success: boolean;
  readonly actor: Actor | null;
  readonly sessionToken: string | null;
  readonly refreshToken: string | null;
  readonly expiresAt: Timestamp | null;
  readonly error: string | null;
}

// Session information
export interface SessionInfo {
  readonly sessionId: SessionId;
  readonly actorId: ActorId;
  readonly createdAt: Timestamp;
  readonly expiresAt: Timestamp;
  readonly isValid: boolean;
  readonly ipAddress: string;
  readonly userAgent: string;
}

// Organizational structure models
export interface Branch {
  readonly id: BranchId;
  readonly name: string;
  readonly address: string;
  readonly administrator: ActorId;
  readonly createdBy: ActorId;
  readonly createdAt: Timestamp;
  readonly departments: DepartmentId[];
  readonly isActive: boolean;
}

export interface Department {
  readonly id: DepartmentId;
  readonly name: string;
  readonly description: string;
  readonly branchId: BranchId;
  readonly leader: ActorId;
  readonly createdBy: ActorId;
  readonly createdAt: Timestamp;
  readonly sections: SectionId[];
  readonly members: ActorId[];
  readonly isActive: boolean;
}

export interface Section {
  readonly id: SectionId;
  readonly name: string;
  readonly description: string;
  readonly departmentId: DepartmentId;
  readonly leader: ActorId;
  readonly createdBy: ActorId;
  readonly createdAt: Timestamp;
  readonly members: ActorId[];
  readonly isActive: boolean;
}

export interface Homecell {
  readonly id: HomecellId;
  readonly name: string;
  readonly description: string;
  readonly leader: ActorId;
  readonly branchId: BranchId;
  readonly meetingLocation: string;
  readonly meetingDay: string;
  readonly meetingTime: string;
  readonly createdBy: ActorId;
  readonly createdAt: Timestamp;
  readonly members: ActorId[];
  readonly isActive: boolean;
}

// Event and attendance models
export interface Event {
  readonly id: EventId;
  readonly name: string;
  readonly description: string;
  readonly branchId: BranchId;
  readonly startTime: Timestamp;
  readonly endTime: Timestamp;
  readonly location: string;
  readonly createdBy: ActorId;
  readonly createdAt: Timestamp;
  readonly attendanceRecords: AttendanceRecordId[];
  readonly isActive: boolean;
}

export interface AttendanceRecord {
  readonly id: AttendanceRecordId;
  readonly memberId: ActorId;
  readonly eventId: EventId;
  readonly timestamp: Timestamp;
  readonly location: string;
  readonly recordedBy: ActorId;
  readonly seatingAssignment: string | null;
  readonly status: AttendanceStatus;
  readonly notes: string | null;
}

// Audit and logging models
export interface AuditEntry {
  readonly id: AuditEntryId;
  readonly entityId: EntityId;
  readonly entityType: string;
  readonly actor: ActorId;
  readonly action: AuditAction;
  readonly timestamp: Timestamp;
  readonly oldValue: JSON | null;
  readonly newValue: JSON | null;
  readonly ipAddress: string;
  readonly userAgent: string;
  readonly isSystemGenerated: boolean;
}

// Data ownership tracking
export interface DataOwnership {
  readonly entityId: EntityId;
  readonly entityType: DataType;
  readonly ownerId: ActorId;
  readonly createdAt: Timestamp;
  readonly transferredFrom: ActorId | null;
  readonly transferredAt: Timestamp | null;
}

// Suspension management
export interface SuspensionRecord {
  readonly id: SuspensionRecordId;
  readonly suspendedActor: ActorId;
  readonly suspendedBy: ActorId;
  readonly reason: string;
  readonly suspendedAt: Timestamp;
  readonly liftedAt: Timestamp | null;
  readonly liftedBy: ActorId | null;
  readonly isActive: boolean;
  readonly notes: string | null;
}

// Reporting and analytics models
export interface Report {
  readonly id: string;
  readonly name: string;
  readonly type: ReportType;
  readonly generatedBy: ActorId;
  readonly generatedAt: Timestamp;
  readonly parameters: JSON;
  readonly data: JSON;
  readonly isSystemGenerated: boolean;
}

export interface ReportSnapshot {
  readonly reportId: string;
  readonly snapshotId: string;
  readonly createdAt: Timestamp;
  readonly requestingActor: ActorId;
  readonly parameters: JSON;
  readonly dataHash: string;
}

// Anomaly detection
export interface AnomalyReport {
  readonly id: string;
  readonly type: AnomalyType;
  readonly severity: 'low' | 'medium' | 'high' | 'critical';
  readonly description: string;
  readonly detectedAt: Timestamp;
  readonly affectedEntities: EntityId[];
  readonly recommendedActions: string[];
  readonly isResolved: boolean;
  readonly resolvedBy: ActorId | null;
  readonly resolvedAt: Timestamp | null;
}

// Communication models
export interface Announcement {
  readonly id: string;
  readonly title: string;
  readonly content: string;
  readonly createdBy: ActorId;
  readonly createdAt: Timestamp;
  readonly targetAudience: ActorId[];
  readonly branchScope: BranchId[];
  readonly departmentScope: DepartmentId[];
  readonly priority: 'low' | 'normal' | 'high' | 'urgent';
  readonly expiresAt: Timestamp | null;
  readonly isActive: boolean;
}

export interface Notification {
  readonly id: string;
  readonly recipientId: ActorId;
  readonly type: NotificationType;
  readonly title: string;
  readonly message: string;
  readonly createdAt: Timestamp;
  readonly readAt: Timestamp | null;
  readonly actionUrl: string | null;
  readonly metadata: JSON;
}

// Backup and recovery models
export interface BackupRecord {
  readonly id: string;
  readonly createdAt: Timestamp;
  readonly size: number;
  readonly checksum: string;
  readonly location: string;
  readonly isEncrypted: boolean;
  readonly retentionUntil: Timestamp;
  readonly isValid: boolean;
  readonly restoredAt: Timestamp | null;
}

// Permission and authorization models
export interface Permission {
  readonly actorId: ActorId;
  readonly resourceType: DataType;
  readonly resourceId: EntityId | null; // null means all resources of this type
  readonly actions: string[];
  readonly grantedBy: ActorId;
  readonly grantedAt: Timestamp;
  readonly expiresAt: Timestamp | null;
}

// Data validation and integrity models
export interface ValidationRule {
  readonly field: string;
  readonly type: 'required' | 'format' | 'range' | 'custom';
  readonly constraint: JSON;
  readonly errorMessage: string;
}

export interface IntegrityCheck {
  readonly id: string;
  readonly entityType: DataType;
  readonly checkType: 'referential' | 'constraint' | 'business_rule';
  readonly description: string;
  readonly lastChecked: Timestamp;
  readonly status: 'passed' | 'failed' | 'warning';
  readonly issues: string[];
}

// API response models
export interface ApiResponse<T = unknown> {
  readonly success: boolean;
  readonly data: T | null;
  readonly error: {
    readonly code: string;
    readonly message: string;
    readonly details?: JSON;
  } | null;
  readonly timestamp: Timestamp;
  readonly requestId: string;
}

export interface PaginatedResponse<T = unknown> {
  readonly items: T[];
  readonly totalCount: number;
  readonly pageSize: number;
  readonly currentPage: number;
  readonly totalPages: number;
  readonly hasNextPage: boolean;
  readonly hasPreviousPage: boolean;
}

// Query and filter models
export interface QueryOptions {
  readonly page?: number;
  readonly pageSize?: number;
  readonly sortBy?: string;
  readonly sortOrder?: 'asc' | 'desc';
  readonly filters?: Record<string, unknown>;
}

export interface HierarchyFilter {
  readonly branchIds?: BranchId[];
  readonly departmentIds?: DepartmentId[];
  readonly sectionIds?: SectionId[];
  readonly homecellIds?: HomecellId[];
  readonly includeInactive?: boolean;
}

// System configuration models
export interface SystemConfig {
  readonly maxSuperAdminCount: number;
  readonly sessionDurationHours: number;
  readonly auditLogRetentionYears: number;
  readonly backupRetentionDays: number;
  readonly passwordPolicy: {
    readonly minLength: number;
    readonly requireUppercase: boolean;
    readonly requireLowercase: boolean;
    readonly requireNumbers: boolean;
    readonly requireSymbols: boolean;
  };
  readonly rateLimiting: {
    readonly windowMs: number;
    readonly maxRequests: number;
  };
}