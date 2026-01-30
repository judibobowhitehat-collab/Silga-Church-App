// Core type definitions for the Church Management System

// Base types
export type UUID = string;
export type Timestamp = Date;
export type JSON = Record<string, unknown>;

// Actor types
export type ActorId = UUID;
export type BranchId = UUID;
export type DepartmentId = UUID;
export type SectionId = UUID;
export type HomecellId = UUID;
export type EventId = UUID;
export type AttendanceRecordId = UUID;
export type AuditEntryId = UUID;
export type SuspensionRecordId = UUID;
export type EntityId = UUID;
export type ResourceId = UUID;
export type SessionId = UUID;

// Actor roles enum - defines the hierarchical authority structure
export enum ActorRole {
  SUPER_ADMIN = 'super_admin',
  ADMIN = 'admin',
  LEADER = 'leader',
  USHER = 'usher',
  MEMBER = 'member',
  SYSTEM = 'system'
}

// Leadership types for different organizational units
export enum LeadershipType {
  BRANCH = 'branch',
  DEPARTMENT = 'department',
  SECTION = 'section',
  HOMECELL = 'homecell'
}

// Attendance status enumeration
export enum AttendanceStatus {
  PRESENT = 'present',
  ABSENT = 'absent',
  LATE = 'late',
  EXCUSED = 'excused'
}

// Audit action types for comprehensive logging
export enum AuditAction {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  ACCESS = 'access',
  LOGIN = 'login',
  LOGOUT = 'logout',
  SUSPEND = 'suspend',
  RESTORE = 'restore',
  ASSIGN_ROLE = 'assign_role',
  TRANSFER_OWNERSHIP = 'transfer_ownership'
}

// Permission actions for authorization
export enum PermissionAction {
  READ = 'read',
  WRITE = 'write',
  DELETE = 'delete',
  ASSIGN = 'assign',
  SUSPEND = 'suspend',
  RESTORE = 'restore'
}

// Data types for ownership tracking
export enum DataType {
  ACTOR = 'actor',
  BRANCH = 'branch',
  DEPARTMENT = 'department',
  SECTION = 'section',
  HOMECELL = 'homecell',
  EVENT = 'event',
  ATTENDANCE_RECORD = 'attendance_record',
  REPORT = 'report',
  ANNOUNCEMENT = 'announcement'
}

// Access types for audit logging
export enum AccessType {
  VIEW = 'view',
  SEARCH = 'search',
  EXPORT = 'export',
  PRINT = 'print'
}

// Mutation types for audit trail
export enum MutationType {
  INSERT = 'insert',
  UPDATE = 'update',
  DELETE = 'delete',
  SOFT_DELETE = 'soft_delete',
  RESTORE = 'restore'
}

// Anomaly types for detection system
export enum AnomalyType {
  PERMISSION_ESCALATION = 'permission_escalation',
  CIRCULAR_AUTHORITY = 'circular_authority',
  ORPHANED_DATA = 'orphaned_data',
  INVALID_HIERARCHY = 'invalid_hierarchy',
  SUSPICIOUS_ACCESS = 'suspicious_access',
  DATA_CORRUPTION = 'data_corruption'
}

// Report types for analytics
export enum ReportType {
  ATTENDANCE_SUMMARY = 'attendance_summary',
  MEMBER_ENGAGEMENT = 'member_engagement',
  ORGANIZATIONAL_STRUCTURE = 'organizational_structure',
  AUDIT_TRAIL = 'audit_trail',
  SUSPENSION_REPORT = 'suspension_report'
}

// Notification types for system alerts
export enum NotificationType {
  ANNOUNCEMENT = 'announcement',
  ALERT = 'alert',
  WARNING = 'warning',
  INFO = 'info',
  SUSPENSION_NOTICE = 'suspension_notice'
}

// Error codes for standardized error handling
export enum ErrorCode {
  // Authentication errors
  INVALID_CREDENTIALS = 'INVALID_CREDENTIALS',
  SESSION_EXPIRED = 'SESSION_EXPIRED',
  ACCOUNT_SUSPENDED = 'ACCOUNT_SUSPENDED',
  
  // Authorization errors
  INSUFFICIENT_PERMISSIONS = 'INSUFFICIENT_PERMISSIONS',
  SCOPE_VIOLATION = 'SCOPE_VIOLATION',
  HIERARCHICAL_VIOLATION = 'HIERARCHICAL_VIOLATION',
  
  // Data integrity errors
  ORPHANED_DATA = 'ORPHANED_DATA',
  REFERENTIAL_INTEGRITY = 'REFERENTIAL_INTEGRITY',
  AUDIT_TRAIL_CORRUPTION = 'AUDIT_TRAIL_CORRUPTION',
  
  // System errors
  DATABASE_ERROR = 'DATABASE_ERROR',
  BACKUP_FAILURE = 'BACKUP_FAILURE',
  ANOMALY_DETECTED = 'ANOMALY_DETECTED',
  
  // Validation errors
  INVALID_INPUT = 'INVALID_INPUT',
  MISSING_REQUIRED_FIELD = 'MISSING_REQUIRED_FIELD',
  CONSTRAINT_VIOLATION = 'CONSTRAINT_VIOLATION'
}

// Authority hierarchy levels for permission calculations
export const AUTHORITY_HIERARCHY: Record<ActorRole, number> = {
  [ActorRole.SUPER_ADMIN]: 5,
  [ActorRole.ADMIN]: 4,
  [ActorRole.LEADER]: 3,
  [ActorRole.USHER]: 2,
  [ActorRole.MEMBER]: 1,
  [ActorRole.SYSTEM]: 6 // System has highest authority for automated operations
};

// Maximum Super_Admin count constraint
export const MAX_SUPER_ADMIN_COUNT = 3;

// Default pagination settings
export const DEFAULT_PAGE_SIZE = 20;
export const MAX_PAGE_SIZE = 100;

// Session configuration
export const SESSION_DURATION_HOURS = 24;
export const REFRESH_TOKEN_DURATION_DAYS = 7;

// Audit log retention settings
export const AUDIT_LOG_RETENTION_YEARS = 7;

// Backup configuration
export const BACKUP_RETENTION_DAYS = 30;
export const BACKUP_SCHEDULE_CRON = '0 2 * * *'; // Daily at 2 AM

// Rate limiting configuration
export const RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000; // 15 minutes
export const RATE_LIMIT_MAX_REQUESTS = 100;

// Password policy
export const MIN_PASSWORD_LENGTH = 8;
export const PASSWORD_REQUIRE_UPPERCASE = true;
export const PASSWORD_REQUIRE_LOWERCASE = true;
export const PASSWORD_REQUIRE_NUMBERS = true;
export const PASSWORD_REQUIRE_SYMBOLS = true;

// Validation constants
export const MAX_NAME_LENGTH = 255;
export const MAX_DESCRIPTION_LENGTH = 1000;
export const MAX_ADDRESS_LENGTH = 500;
export const MAX_EMAIL_LENGTH = 320; // RFC 5321 standard

// Re-export all models
export * from './models';