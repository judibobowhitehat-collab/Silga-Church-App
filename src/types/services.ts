// Service interface definitions for the Church Management System

import {
  Actor,
  ActorCreationData,
  ActorId,
  Credentials,
  AuthResult,
  SessionInfo,
  Branch,
  Department,
  Section,
  Homecell,
  Event,
  AttendanceRecord,
  AuditEntry,
  DataOwnership,
  SuspensionRecord,
  Report,
  AnomalyReport,
  Announcement,
  Notification,
  BackupRecord,
  Permission,
  IntegrityCheck,
  QueryOptions,
  HierarchyFilter,
  PaginatedResponse,
  BranchId,
  DepartmentId,
  SectionId,
  HomecellId,
  EventId,
  AttendanceRecordId,
  EntityId,
  SessionId,
  DataType,
  PermissionAction,
  ActorRole,
  LeadershipType,
  AttendanceStatus,
  ReportType,
  AnomalyType
} from './models';

// Authentication Service Interface
export interface IAuthenticationService {
  authenticate(credentials: Credentials): Promise<AuthResult>;
  validateSession(sessionToken: string): Promise<SessionInfo | null>;
  refreshSession(refreshToken: string): Promise<AuthResult>;
  revokeSession(sessionToken: string): Promise<void>;
  revokeAllSessions(actorId: ActorId): Promise<void>;
  createActor(actorData: ActorCreationData, creator: ActorId): Promise<Actor>;
  changePassword(actorId: ActorId, oldPassword: string, newPassword: string): Promise<boolean>;
  resetPassword(actorId: ActorId, newPassword: string, resetBy: ActorId): Promise<boolean>;
}

// Authorization Service Interface
export interface IAuthorizationService {
  checkPermission(actor: ActorId, resource: EntityId, action: PermissionAction): Promise<boolean>;
  checkRolePermission(actorRole: ActorRole, targetRole: ActorRole, action: PermissionAction): Promise<boolean>;
  getVisibleData<T>(actor: ActorId, dataType: DataType, filters?: HierarchyFilter): Promise<T[]>;
  validateDataOwnership(actor: ActorId, dataEntity: EntityId): Promise<boolean>;
  enforceHierarchicalAccess(actor: ActorId, targetActor: ActorId): Promise<boolean>;
  getActorScope(actorId: ActorId): Promise<{
    branches: BranchId[];
    departments: DepartmentId[];
    sections: SectionId[];
    homecells: HomecellId[];
  }>;
  canAssignRole(assignerRole: ActorRole, targetRole: ActorRole): boolean;
}

// Actor Management Service Interface
export interface IActorManagementService {
  createActor(actorData: ActorCreationData, creator: ActorId): Promise<Actor>;
  getActor(actorId: ActorId): Promise<Actor | null>;
  updateActor(actorId: ActorId, updates: Partial<Actor>, updatedBy: ActorId): Promise<Actor>;
  suspendActor(actorId: ActorId, reason: string, suspendedBy: ActorId): Promise<SuspensionRecord>;
  liftSuspension(suspensionId: string, liftedBy: ActorId): Promise<void>;
  assignRole(actorId: ActorId, role: ActorRole, assignedBy: ActorId): Promise<void>;
  assignToBranch(actorId: ActorId, branchId: BranchId, assignedBy: ActorId): Promise<void>;
  assignToDepartment(actorId: ActorId, departmentId: DepartmentId, assignedBy: ActorId): Promise<void>;
  getActorsByRole(role: ActorRole, requestedBy: ActorId): Promise<Actor[]>;
  getSuperAdminCount(): Promise<number>;
  validateSuperAdminLimit(excludeActorId?: ActorId): Promise<boolean>;
}

// Organizational Structure Service Interface
export interface IOrganizationalService {
  // Branch management
  createBranch(name: string, address: string, administrator: ActorId, createdBy: ActorId): Promise<Branch>;
  getBranch(branchId: BranchId): Promise<Branch | null>;
  updateBranch(branchId: BranchId, updates: Partial<Branch>, updatedBy: ActorId): Promise<Branch>;
  deleteBranch(branchId: BranchId, deletedBy: ActorId): Promise<void>;
  getBranchesByAdmin(adminId: ActorId): Promise<Branch[]>;

  // Department management
  createDepartment(name: string, description: string, branchId: BranchId, leader: ActorId, createdBy: ActorId): Promise<Department>;
  getDepartment(departmentId: DepartmentId): Promise<Department | null>;
  updateDepartment(departmentId: DepartmentId, updates: Partial<Department>, updatedBy: ActorId): Promise<Department>;
  deleteDepartment(departmentId: DepartmentId, deletedBy: ActorId): Promise<void>;
  getDepartmentsByBranch(branchId: BranchId): Promise<Department[]>;

  // Section management
  createSection(name: string, description: string, departmentId: DepartmentId, leader: ActorId, createdBy: ActorId): Promise<Section>;
  getSection(sectionId: SectionId): Promise<Section | null>;
  updateSection(sectionId: SectionId, updates: Partial<Section>, updatedBy: ActorId): Promise<Section>;
  deleteSection(sectionId: SectionId, deletedBy: ActorId): Promise<void>;
  getSectionsByDepartment(departmentId: DepartmentId): Promise<Section[]>;

  // Homecell management
  createHomecell(name: string, description: string, leader: ActorId, branchId: BranchId, meetingLocation: string, createdBy: ActorId): Promise<Homecell>;
  getHomecell(homecellId: HomecellId): Promise<Homecell | null>;
  updateHomecell(homecellId: HomecellId, updates: Partial<Homecell>, updatedBy: ActorId): Promise<Homecell>;
  deleteHomecell(homecellId: HomecellId, deletedBy: ActorId): Promise<void>;
  getHomecellsByBranch(branchId: BranchId): Promise<Homecell[]>;

  // Hierarchy operations
  getOrganizationalHierarchy(rootBranchId?: BranchId): Promise<{
    branches: Branch[];
    departments: Department[];
    sections: Section[];
    homecells: Homecell[];
  }>;
  validateHierarchicalRelationship(parentType: DataType, parentId: EntityId, childType: DataType, childId: EntityId): Promise<boolean>;
}

// Attendance Service Interface
export interface IAttendanceService {
  recordAttendance(memberId: ActorId, eventId: EventId, status: AttendanceStatus, recordedBy: ActorId, seatingAssignment?: string): Promise<AttendanceRecord>;
  updateAttendanceStatus(recordId: AttendanceRecordId, status: AttendanceStatus, updatedBy: ActorId): Promise<AttendanceRecord>;
  assignSeating(recordId: AttendanceRecordId, seatingAssignment: string, assignedBy: ActorId): Promise<AttendanceRecord>;
  getAttendanceByEvent(eventId: EventId, requestedBy: ActorId): Promise<AttendanceRecord[]>;
  getAttendanceByMember(memberId: ActorId, requestedBy: ActorId, options?: QueryOptions): Promise<PaginatedResponse<AttendanceRecord>>;
  getAttendanceStatistics(eventId: EventId, requestedBy: ActorId): Promise<{
    totalRegistered: number;
    present: number;
    absent: number;
    late: number;
    excused: number;
  }>;
  createEvent(name: string, description: string, branchId: BranchId, startTime: Date, endTime: Date, location: string, createdBy: ActorId): Promise<Event>;
  getEvent(eventId: EventId): Promise<Event | null>;
  getEventsByBranch(branchId: BranchId, requestedBy: ActorId): Promise<Event[]>;
}

// Audit Service Interface
export interface IAuditService {
  logMutation(actor: ActorId, entityId: EntityId, entityType: string, action: string, oldValue: unknown, newValue: unknown, ipAddress?: string, userAgent?: string): Promise<AuditEntry>;
  logAccess(actor: ActorId, resource: EntityId, action: string, ipAddress?: string, userAgent?: string): Promise<AuditEntry>;
  getAuditTrail(entityId: EntityId, requestedBy: ActorId, options?: QueryOptions): Promise<PaginatedResponse<AuditEntry>>;
  getActorAuditHistory(actorId: ActorId, requestedBy: ActorId, options?: QueryOptions): Promise<PaginatedResponse<AuditEntry>>;
  detectAnomalies(): Promise<AnomalyReport[]>;
  validateAuditIntegrity(): Promise<IntegrityCheck[]>;
  archiveOldAuditEntries(olderThanYears: number): Promise<number>;
}

// Data Ownership Service Interface
export interface IDataOwnershipService {
  assignOwnership(entityId: EntityId, entityType: DataType, ownerId: ActorId): Promise<DataOwnership>;
  transferOwnership(entityId: EntityId, entityType: DataType, newOwnerId: ActorId, transferredBy: ActorId): Promise<DataOwnership>;
  getOwnership(entityId: EntityId, entityType: DataType): Promise<DataOwnership | null>;
  getOwnedEntities(ownerId: ActorId, entityType?: DataType): Promise<DataOwnership[]>;
  validateOwnership(entityId: EntityId, entityType: DataType, actorId: ActorId): Promise<boolean>;
  handleOwnerSuspension(suspendedActorId: ActorId): Promise<DataOwnership[]>;
  preventOrphanedData(entityId: EntityId, entityType: DataType): Promise<boolean>;
}

// Reporting Service Interface
export interface IReportingService {
  generateReport(type: ReportType, parameters: Record<string, unknown>, requestedBy: ActorId): Promise<Report>;
  getReport(reportId: string, requestedBy: ActorId): Promise<Report | null>;
  getReportsByActor(actorId: ActorId, requestedBy: ActorId, options?: QueryOptions): Promise<PaginatedResponse<Report>>;
  scheduleAutomatedReport(type: ReportType, parameters: Record<string, unknown>, schedule: string): Promise<string>;
  getAttendanceReport(branchId: BranchId, startDate: Date, endDate: Date, requestedBy: ActorId): Promise<Report>;
  getMemberEngagementReport(departmentId: DepartmentId, requestedBy: ActorId): Promise<Report>;
  getOrganizationalStructureReport(requestedBy: ActorId): Promise<Report>;
  getAuditTrailReport(entityId: EntityId, requestedBy: ActorId): Promise<Report>;
}

// Communication Service Interface
export interface ICommunicationService {
  createAnnouncement(title: string, content: string, createdBy: ActorId, targetAudience: ActorId[], branchScope?: BranchId[], departmentScope?: DepartmentId[]): Promise<Announcement>;
  getAnnouncements(recipientId: ActorId, options?: QueryOptions): Promise<PaginatedResponse<Announcement>>;
  sendNotification(recipientId: ActorId, type: string, title: string, message: string, actionUrl?: string): Promise<Notification>;
  getNotifications(recipientId: ActorId, unreadOnly?: boolean, options?: QueryOptions): Promise<PaginatedResponse<Notification>>;
  markNotificationAsRead(notificationId: string, readBy: ActorId): Promise<void>;
  broadcastToScope(message: string, branchIds: BranchId[], departmentIds: DepartmentId[], createdBy: ActorId): Promise<Announcement>;
}

// Backup Service Interface
export interface IBackupService {
  createBackup(): Promise<BackupRecord>;
  restoreFromBackup(backupId: string, requestedBy: ActorId): Promise<void>;
  validateBackup(backupId: string): Promise<boolean>;
  getBackupHistory(options?: QueryOptions): Promise<PaginatedResponse<BackupRecord>>;
  scheduleBackup(schedule: string): Promise<void>;
  cleanupExpiredBackups(): Promise<number>;
  encryptBackup(backupId: string): Promise<void>;
  verifyBackupIntegrity(backupId: string): Promise<boolean>;
}

// Validation Service Interface
export interface IValidationService {
  validateActorData(actorData: Partial<Actor>): Promise<string[]>;
  validateOrganizationalData(entityType: DataType, data: Record<string, unknown>): Promise<string[]>;
  validateHierarchicalConstraints(parentType: DataType, parentId: EntityId, childType: DataType, childId: EntityId): Promise<string[]>;
  validateBusinessRules(entityType: DataType, data: Record<string, unknown>, context: Record<string, unknown>): Promise<string[]>;
  sanitizeInput(input: string): string;
  validateEmail(email: string): boolean;
  validatePassword(password: string): { isValid: boolean; errors: string[] };
}

// Anomaly Detection Service Interface
export interface IAnomalyDetectionService {
  detectPermissionEscalation(): Promise<AnomalyReport[]>;
  detectCircularAuthority(): Promise<AnomalyReport[]>;
  detectOrphanedData(): Promise<AnomalyReport[]>;
  detectSuspiciousAccess(): Promise<AnomalyReport[]>;
  detectDataCorruption(): Promise<AnomalyReport[]>;
  runAllDetections(): Promise<AnomalyReport[]>;
  resolveAnomaly(anomalyId: string, resolvedBy: ActorId, resolution: string): Promise<void>;
  getAnomalyHistory(options?: QueryOptions): Promise<PaginatedResponse<AnomalyReport>>;
}

// System Health Service Interface
export interface ISystemHealthService {
  checkDatabaseHealth(): Promise<{ status: 'healthy' | 'degraded' | 'unhealthy'; details: string[] }>;
  checkBackupHealth(): Promise<{ status: 'healthy' | 'degraded' | 'unhealthy'; details: string[] }>;
  checkAuditIntegrity(): Promise<{ status: 'healthy' | 'degraded' | 'unhealthy'; details: string[] }>;
  checkReferentialIntegrity(): Promise<{ status: 'healthy' | 'degraded' | 'unhealthy'; details: string[] }>;
  getSystemMetrics(): Promise<{
    totalActors: number;
    activeSessions: number;
    totalBranches: number;
    totalDepartments: number;
    recentAuditEntries: number;
    systemUptime: number;
  }>;
  performHealthCheck(): Promise<{
    overall: 'healthy' | 'degraded' | 'unhealthy';
    components: Record<string, { status: string; details: string[] }>;
  }>;
}