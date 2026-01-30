# Design Document: Church Management System

## Overview

The Church Management System is a hierarchical authority and permission management platform built around a strict downward authority flow model. The system enforces role-based access control (RBAC) with six distinct actor types, comprehensive data ownership tracking, and immutable audit logging.

The architecture follows a layered approach with clear separation between authentication, authorization, business logic, and data persistence layers. The system prioritizes data integrity, accountability, and operational efficiency while preventing permission chaos through well-defined hierarchical relationships.

## Architecture

### High-Level Architecture

```mermaid
graph TB
    subgraph "Presentation Layer"
        UI[Web Interface]
        API[REST API Gateway]
    end
    
    subgraph "Application Layer"
        AUTH[Authentication Service]
        AUTHZ[Authorization Service]
        BL[Business Logic Services]
        AUDIT[Audit Service]
    end
    
    subgraph "Data Layer"
        DB[(Primary Database)]
        AUDIT_DB[(Audit Database)]
        BACKUP[(Backup Storage)]
    end
    
    UI --> API
    API --> AUTH
    API --> AUTHZ
    API --> BL
    BL --> AUDIT
    AUDIT --> AUDIT_DB
    BL --> DB
    DB --> BACKUP
```

### Service Architecture

The system is composed of several core services:

1. **Authentication Service**: Manages actor identity verification and session management
2. **Authorization Service**: Enforces hierarchical permissions and data visibility rules
3. **Actor Management Service**: Handles actor lifecycle, role assignments, and suspensions
4. **Organizational Structure Service**: Manages branches, departments, sections, and homecells
5. **Attendance Service**: Handles presence tracking and seating management
6. **Reporting Service**: Generates analytics and reports with proper access control
7. **Audit Service**: Maintains immutable logs of all system mutations
8. **Backup Service**: Handles automated backups and data recovery

### Security Architecture

The security model implements defense-in-depth with multiple layers:

- **Authentication Layer**: Multi-factor authentication with session management
- **Authorization Layer**: Hierarchical RBAC with data ownership validation
- **Data Layer**: Encryption at rest and in transit
- **Audit Layer**: Immutable logging with integrity verification
- **Network Layer**: TLS encryption and API rate limiting

## Components and Interfaces

### Core Components

#### Authentication Component
```typescript
interface AuthenticationService {
  authenticate(credentials: Credentials): Promise<AuthResult>
  validateSession(sessionToken: string): Promise<SessionInfo>
  revokeSession(sessionToken: string): Promise<void>
  createActor(actorData: ActorCreationData, creator: ActorId): Promise<Actor>
}
```

#### Authorization Component
```typescript
interface AuthorizationService {
  checkPermission(actor: ActorId, resource: ResourceId, action: Action): Promise<boolean>
  getVisibleData(actor: ActorId, dataType: DataType): Promise<DataSet>
  validateDataOwnership(actor: ActorId, dataEntity: DataEntityId): Promise<boolean>
  enforceHierarchicalAccess(actor: ActorId, targetActor: ActorId): Promise<boolean>
}
```

#### Audit Component
```typescript
interface AuditService {
  logMutation(actor: ActorId, entity: EntityId, action: MutationType, oldValue: any, newValue: any): Promise<AuditEntry>
  logAccess(actor: ActorId, resource: ResourceId, action: AccessType): Promise<AuditEntry>
  getAuditTrail(entity: EntityId, actor: ActorId): Promise<AuditEntry[]>
  detectAnomalies(): Promise<AnomalyReport[]>
}
```

### API Interfaces

#### Actor Management API
```typescript
interface ActorAPI {
  POST /actors - Create new actor (Super_Admin only)
  GET /actors/{id} - Get actor details (with hierarchy validation)
  PUT /actors/{id} - Update actor (with ownership validation)
  DELETE /actors/{id} - Suspend actor (with authority validation)
  POST /actors/{id}/assign-role - Assign role to actor
  GET /actors/{id}/permissions - Get actor permissions
}
```

#### Organizational Structure API
```typescript
interface OrganizationAPI {
  POST /branches - Create branch (Admin+)
  GET /branches - List accessible branches
  POST /branches/{id}/departments - Create department
  POST /departments/{id}/sections - Create section
  GET /structure/hierarchy - Get organizational hierarchy
}
```

#### Attendance API
```typescript
interface AttendanceAPI {
  POST /attendance/record - Record attendance (Usher+)
  GET /attendance/reports - Get attendance reports (Leader+)
  PUT /attendance/{id}/seating - Assign seating (Usher+)
  GET /attendance/member/{id} - Get member attendance history
}
```

## Data Models

### Core Entity Models

#### Actor Model
```typescript
interface Actor {
  id: ActorId
  username: string
  email: string
  role: ActorRole
  createdBy: ActorId
  createdAt: timestamp
  lastLogin: timestamp
  isActive: boolean
  suspensionRecord?: SuspensionRecord
  assignedBranches: BranchId[]
  assignedDepartments: DepartmentId[]
}

enum ActorRole {
  SUPER_ADMIN = "super_admin",
  ADMIN = "admin", 
  LEADER = "leader",
  USHER = "usher",
  MEMBER = "member",
  SYSTEM = "system"
}
```

#### Organizational Structure Models
```typescript
interface Branch {
  id: BranchId
  name: string
  address: string
  administrator: ActorId
  createdBy: ActorId
  createdAt: timestamp
  departments: DepartmentId[]
}

interface Department {
  id: DepartmentId
  name: string
  branchId: BranchId
  leader: ActorId
  createdBy: ActorId
  createdAt: timestamp
  sections: SectionId[]
  members: ActorId[]
}

interface Section {
  id: SectionId
  name: string
  departmentId: DepartmentId
  leader: ActorId
  createdBy: ActorId
  createdAt: timestamp
  members: ActorId[]
}

interface Homecell {
  id: HomecellId
  name: string
  leader: ActorId
  branchId: BranchId
  meetingLocation: string
  createdBy: ActorId
  createdAt: timestamp
  members: ActorId[]
}
```

#### Attendance Models
```typescript
interface AttendanceRecord {
  id: AttendanceRecordId
  memberId: ActorId
  eventId: EventId
  timestamp: timestamp
  location: string
  recordedBy: ActorId
  seatingAssignment?: string
  status: AttendanceStatus
}

enum AttendanceStatus {
  PRESENT = "present",
  ABSENT = "absent",
  LATE = "late",
  EXCUSED = "excused"
}

interface Event {
  id: EventId
  name: string
  branchId: BranchId
  startTime: timestamp
  endTime: timestamp
  createdBy: ActorId
  attendanceRecords: AttendanceRecordId[]
}
```

#### Audit Models
```typescript
interface AuditEntry {
  id: AuditEntryId
  entityId: EntityId
  entityType: string
  actor: ActorId
  action: AuditAction
  timestamp: timestamp
  oldValue: JSON
  newValue: JSON
  ipAddress: string
  userAgent: string
  isSystemGenerated: boolean
}

enum AuditAction {
  CREATE = "create",
  UPDATE = "update", 
  DELETE = "delete",
  ACCESS = "access",
  LOGIN = "login",
  LOGOUT = "logout",
  SUSPEND = "suspend",
  RESTORE = "restore"
}
```

#### Data Ownership Model
```typescript
interface DataOwnership {
  entityId: EntityId
  entityType: string
  ownerId: ActorId
  createdAt: timestamp
  transferredFrom?: ActorId
  transferredAt?: timestamp
}
```

#### Suspension Model
```typescript
interface SuspensionRecord {
  id: SuspensionRecordId
  suspendedActor: ActorId
  suspendedBy: ActorId
  reason: string
  suspendedAt: timestamp
  liftedAt?: timestamp
  liftedBy?: ActorId
  isActive: boolean
}
```

### Database Schema Design

The system uses a relational database with the following key design principles:

1. **Hierarchical Relationships**: Foreign key constraints enforce organizational hierarchy
2. **Data Ownership**: Every mutable entity has an associated ownership record
3. **Audit Trail**: Separate audit database with append-only structure
4. **Referential Integrity**: Cascading updates and deletes with proper constraint handling
5. **Indexing Strategy**: Optimized for hierarchical queries and audit trail searches

```sql
-- Core actor table with role hierarchy
CREATE TABLE actors (
    id UUID PRIMARY KEY,
    username VARCHAR(255) UNIQUE NOT NULL,
    email VARCHAR(255) UNIQUE NOT NULL,
    role actor_role NOT NULL,
    created_by UUID REFERENCES actors(id),
    created_at TIMESTAMP DEFAULT NOW(),
    last_login TIMESTAMP,
    is_active BOOLEAN DEFAULT TRUE,
    password_hash VARCHAR(255) NOT NULL
);

-- Organizational hierarchy tables
CREATE TABLE branches (
    id UUID PRIMARY KEY,
    name VARCHAR(255) NOT NULL,
    address TEXT,
    administrator UUID REFERENCES actors(id),
    created_by UUID REFERENCES actors(id),
    created_at TIMESTAMP DEFAULT NOW()
);

-- Data ownership tracking
CREATE TABLE data_ownership (
    entity_id UUID NOT NULL,
    entity_type VARCHAR(100) NOT NULL,
    owner_id UUID REFERENCES actors(id),
    created_at TIMESTAMP DEFAULT NOW(),
    transferred_from UUID REFERENCES actors(id),
    transferred_at TIMESTAMP,
    PRIMARY KEY (entity_id, entity_type)
);

-- Immutable audit log
CREATE TABLE audit_log (
    id UUID PRIMARY KEY,
    entity_id UUID NOT NULL,
    entity_type VARCHAR(100) NOT NULL,
    actor_id UUID REFERENCES actors(id),
    action audit_action NOT NULL,
    timestamp TIMESTAMP DEFAULT NOW(),
    old_value JSONB,
    new_value JSONB,
    ip_address INET,
    user_agent TEXT,
    is_system_generated BOOLEAN DEFAULT FALSE
);
```

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system—essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

Before defining the correctness properties, I need to analyze the acceptance criteria to determine which ones are testable through property-based testing.

### Property Reflection

After analyzing all acceptance criteria, several properties can be consolidated to eliminate redundancy:

- Authentication properties (1.1, 1.3, 1.5) combine into comprehensive authentication validation
- Authority flow properties (2.1, 2.5) combine into hierarchical authority enforcement  
- Data access properties (3.1-3.6) consolidate into role-based access control validation
- Audit logging properties (4.2, 4.3, 9.4) combine into comprehensive audit trail validation
- Suspension properties (8.1, 8.3, 8.4) consolidate into suspension lifecycle management

### Correctness Properties

Property 1: Authentication and Access Control
*For any* actor and credentials combination, the system should grant access if and only if the credentials are valid, the actor is not suspended, and proper audit logging occurs for all attempts
**Validates: Requirements 1.1, 1.3, 1.5**

Property 2: Hierarchical Authority Enforcement  
*For any* authority assignment operation, the system should only allow assignments that follow the strict hierarchy (Super_Admin → Admin → Leader → Usher → Member) and prevent any actor from granting authority equal to or higher than their own level
**Validates: Requirements 2.1, 2.5**

Property 3: Super_Admin Count Invariant
*For any* sequence of actor creation and deletion operations, the system should maintain no more than 3 Super_Admin actors at any time
**Validates: Requirements 1.4**

Property 4: Role-Based Data Access Control
*For any* data access request, the system should grant visibility only to data within the actor's authority scope based on their role and organizational assignments
**Validates: Requirements 3.1, 3.2, 3.3, 3.4, 3.5, 3.6**

Property 5: Data Ownership Assignment
*For any* data entity creation, the system should assign exactly one data owner and prevent creation of orphaned entities without ownership
**Validates: Requirements 4.1, 4.4**

Property 6: Comprehensive Audit Trail
*For any* data mutation or access operation, the system should create an immutable audit log entry containing the actor, timestamp, and nature of change
**Validates: Requirements 4.2, 4.3, 9.4**

Property 7: Ownership Transfer on Suspension
*For any* data owner suspension or removal, the system should automatically reassign ownership to their immediate superior in the authority hierarchy
**Validates: Requirements 4.5**

Property 8: Organizational Hierarchy Maintenance
*For any* organizational structure operation, the system should maintain proper hierarchical relationships between branches, departments, and sections, and update related permissions accordingly
**Validates: Requirements 5.4, 5.5**

Property 9: Authority-Scoped Operations
*For any* administrative operation (branch creation, department creation, leader assignment), the system should only allow operations within the actor's authority scope and assign proper permissions
**Validates: Requirements 5.1, 5.2, 5.3**

Property 10: Attendance Record Integrity
*For any* attendance operation, the system should create proper records with required metadata and enforce area-based access control for ushers
**Validates: Requirements 6.1, 6.2, 6.3, 6.4, 6.5**

Property 11: Report and Analytics Access Control
*For any* report or analytics request, the system should generate data only within the requesting actor's authority scope and create proper snapshots with metadata
**Validates: Requirements 7.1, 7.2, 7.3, 7.5**

Property 12: Automated Report Ownership
*For any* system-generated automated report, the system should assign System as the data owner and ensure proper audit trail
**Validates: Requirements 7.4**

Property 13: Suspension Lifecycle Management
*For any* suspension operation, the system should immediately revoke access, create suspension records, prevent suspended actor access, and properly restore permissions when lifted
**Validates: Requirements 8.1, 8.2, 8.3, 8.4**

Property 14: Suspension Record Permanence
*For any* suspension record, the system should maintain it as a permanent audit trail entry that cannot be deleted or modified
**Validates: Requirements 8.5**

Property 15: Automated Calculation Accuracy
*For any* attendance data set, the system should calculate accurate totals and generate correct summary reports
**Validates: Requirements 9.1**

Property 16: Anomaly Detection and Response
*For any* data anomaly detected by the system, appropriate administrator alerts should be generated based on the anomaly type and organizational hierarchy
**Validates: Requirements 9.2**

Property 17: Input Validation Completeness
*For any* user input, the system should perform automated validation checks appropriate to the data type and context
**Validates: Requirements 9.3**

Property 18: Circular Authority Prevention
*For any* authority relationship creation attempt, the system should detect and prevent circular authority relationships
**Validates: Requirements 9.5**

Property 19: Member Profile Access Control
*For any* member profile access, the system should allow members to view and update their own information while preventing access to other members' personal data
**Validates: Requirements 10.1, 10.2, 10.4**

Property 20: Announcement Delivery Scope
*For any* announcement sent by leaders or admins, the system should deliver it only to members within their authority scope
**Validates: Requirements 10.3**

Property 21: Profile Update Logging and Notification
*For any* member profile update, the system should log the changes and notify the member's assigned leader
**Validates: Requirements 10.5**

Property 22: Backup Automation and Completeness
*For any* daily backup operation, the system should include all data entities and maintain proper scheduling
**Validates: Requirements 11.1**

Property 23: Data Corruption Response
*For any* detected data corruption, the system should alert Super_Admins and initiate appropriate recovery procedures
**Validates: Requirements 11.2**

Property 24: Referential Integrity Maintenance
*For any* database operation, the system should maintain referential integrity across all data relationships
**Validates: Requirements 11.3**

Property 25: Backup Restoration Completeness
*For any* backup restoration operation, the system should preserve all audit log entries and ownership records
**Validates: Requirements 11.4**

Property 26: Encryption Implementation
*For any* data storage or backup operation, the system should apply industry-standard encryption to all stored data and backup files
**Validates: Requirements 11.5**

## Error Handling

### Error Categories

The system implements comprehensive error handling across multiple categories:

#### Authentication Errors
- **Invalid Credentials**: Return standardized error response, log attempt, implement rate limiting
- **Session Expiry**: Graceful session termination with redirect to login
- **Account Suspension**: Clear error message with contact information for resolution

#### Authorization Errors  
- **Insufficient Permissions**: Clear error message indicating required permission level
- **Scope Violations**: Detailed error explaining authority scope limitations
- **Hierarchical Violations**: Error message explaining proper authority flow

#### Data Integrity Errors
- **Orphaned Data**: Prevent creation, require ownership assignment
- **Referential Integrity**: Cascade operations or prevent deletion with clear messaging
- **Audit Trail Corruption**: System alerts, automatic recovery procedures

#### System Errors
- **Database Connectivity**: Graceful degradation, retry mechanisms, admin alerts
- **Backup Failures**: Immediate Super_Admin notification, retry procedures
- **Anomaly Detection**: Automated alerts with severity classification

### Error Response Format

```typescript
interface ErrorResponse {
  error: {
    code: string
    message: string
    details?: any
    timestamp: string
    requestId: string
  }
}
```

### Recovery Procedures

1. **Data Corruption**: Automated detection, Super_Admin alerts, rollback to last known good state
2. **Permission Inconsistencies**: Automated repair based on organizational hierarchy
3. **Audit Trail Gaps**: System alerts, manual investigation procedures
4. **Backup Failures**: Multiple backup strategies, offsite replication

## Testing Strategy

### Dual Testing Approach

The system requires both unit testing and property-based testing for comprehensive coverage:

**Unit Tests**: Focus on specific examples, edge cases, and integration points
- Authentication flows with specific credential combinations
- Permission boundary conditions
- Error handling scenarios
- Database transaction rollbacks
- API endpoint integration

**Property Tests**: Verify universal properties across all inputs using randomized data
- Hierarchical authority enforcement across all possible role combinations
- Data access control with randomly generated organizational structures
- Audit trail completeness across all operation types
- Data ownership consistency across all entity types

### Property-Based Testing Configuration

**Testing Framework**: Use Hypothesis (Python), fast-check (TypeScript), or QuickCheck (Haskell) depending on implementation language
**Test Configuration**: Minimum 100 iterations per property test to ensure comprehensive coverage
**Test Tagging**: Each property test must reference its design document property

Tag format: **Feature: church-management-system, Property {number}: {property_text}**

### Test Data Generation

**Hierarchical Data Generators**:
- Random organizational structures with valid hierarchy
- Actor role combinations respecting authority flow
- Permission matrices covering all role-resource combinations

**Audit Trail Generators**:
- Random operation sequences with proper audit logging
- Timestamp consistency across related operations
- Actor identity consistency in audit chains

**Edge Case Generators**:
- Boundary conditions for Super_Admin count (exactly 3)
- Maximum depth organizational hierarchies
- Concurrent access scenarios with proper locking

### Integration Testing

**End-to-End Scenarios**:
- Complete actor lifecycle from creation to suspension
- Organizational structure changes with permission updates
- Attendance recording and reporting workflows
- Backup and recovery procedures

**Performance Testing**:
- Hierarchical query performance with deep organizational structures
- Audit log query performance with large datasets
- Concurrent user access with proper isolation

### Security Testing

**Penetration Testing**:
- Authority escalation attempts
- Data access boundary violations
- Session hijacking and replay attacks
- SQL injection and input validation bypass

**Compliance Testing**:
- Audit trail completeness verification
- Data encryption validation
- Backup integrity verification
- Recovery procedure validation

The testing strategy ensures that both specific scenarios (unit tests) and universal behaviors (property tests) are thoroughly validated, providing confidence in system correctness and security.