-- Church Management System Database Schema
-- Hierarchical authority and permission management platform

-- Enable UUID extension
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- Create custom types
CREATE TYPE actor_role AS ENUM (
    'super_admin',
    'admin', 
    'leader',
    'usher',
    'member',
    'system'
);

CREATE TYPE audit_action AS ENUM (
    'create',
    'update', 
    'delete',
    'access',
    'login',
    'logout',
    'suspend',
    'restore'
);

CREATE TYPE attendance_status AS ENUM (
    'present',
    'absent',
    'late',
    'excused'
);

CREATE TYPE leader_type AS ENUM (
    'branch',
    'department',
    'homecell',
    'section'
);

-- Core actor table with role hierarchy
CREATE TABLE actors (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    username VARCHAR(255) UNIQUE NOT NULL,
    email VARCHAR(255) UNIQUE NOT NULL,
    role actor_role NOT NULL,
    created_by UUID REFERENCES actors(id),
    created_at TIMESTAMP DEFAULT NOW(),
    last_login TIMESTAMP,
    is_active BOOLEAN DEFAULT TRUE,
    password_hash VARCHAR(255) NOT NULL,
    leader_type leader_type NULL -- Only for leaders
);

-- Sessions for authentication
CREATE TABLE sessions (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    actor_id UUID NOT NULL REFERENCES actors(id),
    token VARCHAR(255) UNIQUE NOT NULL,
    created_at TIMESTAMP DEFAULT NOW(),
    expires_at TIMESTAMP NOT NULL,
    is_active BOOLEAN DEFAULT TRUE,
    ip_address INET,
    user_agent TEXT
);

-- Organizational hierarchy tables
CREATE TABLE branches (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    name VARCHAR(255) NOT NULL,
    address TEXT,
    administrator UUID REFERENCES actors(id),
    created_by UUID REFERENCES actors(id),
    created_at TIMESTAMP DEFAULT NOW()
);

CREATE TABLE departments (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    name VARCHAR(255) NOT NULL,
    branch_id UUID NOT NULL REFERENCES branches(id),
    leader UUID REFERENCES actors(id),
    created_by UUID REFERENCES actors(id),
    created_at TIMESTAMP DEFAULT NOW()
);

CREATE TABLE sections (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    name VARCHAR(255) NOT NULL,
    department_id UUID NOT NULL REFERENCES departments(id),
    leader UUID REFERENCES actors(id),
    created_by UUID REFERENCES actors(id),
    created_at TIMESTAMP DEFAULT NOW()
);

CREATE TABLE homecells (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    name VARCHAR(255) NOT NULL,
    leader UUID NOT NULL REFERENCES actors(id),
    branch_id UUID NOT NULL REFERENCES branches(id),
    meeting_location TEXT,
    created_by UUID REFERENCES actors(id),
    created_at TIMESTAMP DEFAULT NOW()
);

-- Actor assignments to organizational units
CREATE TABLE actor_branch_assignments (
    actor_id UUID REFERENCES actors(id),
    branch_id UUID REFERENCES branches(id),
    assigned_by UUID REFERENCES actors(id),
    assigned_at TIMESTAMP DEFAULT NOW(),
    PRIMARY KEY (actor_id, branch_id)
);

CREATE TABLE actor_department_assignments (
    actor_id UUID REFERENCES actors(id),
    department_id UUID REFERENCES departments(id),
    assigned_by UUID REFERENCES actors(id),
    assigned_at TIMESTAMP DEFAULT NOW(),
    PRIMARY KEY (actor_id, department_id)
);

CREATE TABLE actor_section_assignments (
    actor_id UUID REFERENCES actors(id),
    section_id UUID REFERENCES sections(id),
    assigned_by UUID REFERENCES actors(id),
    assigned_at TIMESTAMP DEFAULT NOW(),
    PRIMARY KEY (actor_id, section_id)
);

CREATE TABLE actor_homecell_assignments (
    actor_id UUID REFERENCES actors(id),
    homecell_id UUID REFERENCES homecells(id),
    assigned_by UUID REFERENCES actors(id),
    assigned_at TIMESTAMP DEFAULT NOW(),
    PRIMARY KEY (actor_id, homecell_id)
);

-- Events and attendance
CREATE TABLE events (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    name VARCHAR(255) NOT NULL,
    branch_id UUID NOT NULL REFERENCES branches(id),
    start_time TIMESTAMP NOT NULL,
    end_time TIMESTAMP NOT NULL,
    created_by UUID REFERENCES actors(id),
    created_at TIMESTAMP DEFAULT NOW()
);

CREATE TABLE attendance_records (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    member_id UUID NOT NULL REFERENCES actors(id),
    event_id UUID NOT NULL REFERENCES events(id),
    timestamp TIMESTAMP DEFAULT NOW(),
    location VARCHAR(255),
    recorded_by UUID NOT NULL REFERENCES actors(id),
    seating_assignment VARCHAR(255),
    status attendance_status NOT NULL DEFAULT 'present'
);

-- Suspension records
CREATE TABLE suspension_records (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    suspended_actor UUID NOT NULL REFERENCES actors(id),
    suspended_by UUID NOT NULL REFERENCES actors(id),
    reason TEXT NOT NULL,
    suspended_at TIMESTAMP DEFAULT NOW(),
    lifted_at TIMESTAMP,
    lifted_by UUID REFERENCES actors(id),
    is_active BOOLEAN DEFAULT TRUE
);

-- Data ownership tracking
CREATE TABLE data_ownership (
    entity_id UUID NOT NULL,
    entity_type VARCHAR(100) NOT NULL,
    owner_id UUID NOT NULL REFERENCES actors(id),
    created_at TIMESTAMP DEFAULT NOW(),
    transferred_from UUID REFERENCES actors(id),
    transferred_at TIMESTAMP,
    PRIMARY KEY (entity_id, entity_type)
);

-- Report snapshots
CREATE TABLE report_snapshots (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    name VARCHAR(255) NOT NULL,
    generated_by UUID NOT NULL REFERENCES actors(id),
    generated_at TIMESTAMP DEFAULT NOW(),
    data JSONB NOT NULL,
    report_type VARCHAR(100) NOT NULL
);

-- Announcements
CREATE TABLE announcements (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    title VARCHAR(255) NOT NULL,
    content TEXT NOT NULL,
    created_by UUID NOT NULL REFERENCES actors(id),
    created_at TIMESTAMP DEFAULT NOW(),
    target_branch_id UUID REFERENCES branches(id),
    target_department_id UUID REFERENCES departments(id),
    target_section_id UUID REFERENCES sections(id)
);

-- Immutable audit log (separate from main database for security)
CREATE TABLE audit_log (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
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

-- Indexes for performance
CREATE INDEX idx_actors_role ON actors(role);
CREATE INDEX idx_actors_created_by ON actors(created_by);
CREATE INDEX idx_sessions_actor_id ON sessions(actor_id);
CREATE INDEX idx_sessions_token ON sessions(token);
CREATE INDEX idx_branches_administrator ON branches(administrator);
CREATE INDEX idx_departments_branch_id ON departments(branch_id);
CREATE INDEX idx_departments_leader ON departments(leader);
CREATE INDEX idx_sections_department_id ON sections(department_id);
CREATE INDEX idx_sections_leader ON sections(leader);
CREATE INDEX idx_homecells_leader ON homecells(leader);
CREATE INDEX idx_homecells_branch_id ON homecells(branch_id);
CREATE INDEX idx_attendance_member_id ON attendance_records(member_id);
CREATE INDEX idx_attendance_event_id ON attendance_records(event_id);
CREATE INDEX idx_attendance_recorded_by ON attendance_records(recorded_by);
CREATE INDEX idx_suspension_suspended_actor ON suspension_records(suspended_actor);
CREATE INDEX idx_suspension_is_active ON suspension_records(is_active);
CREATE INDEX idx_data_ownership_entity ON data_ownership(entity_id, entity_type);
CREATE INDEX idx_data_ownership_owner ON data_ownership(owner_id);
CREATE INDEX idx_audit_log_entity ON audit_log(entity_id, entity_type);
CREATE INDEX idx_audit_log_actor ON audit_log(actor_id);
CREATE INDEX idx_audit_log_timestamp ON audit_log(timestamp);

-- Constraints to enforce business rules
ALTER TABLE actors ADD CONSTRAINT check_super_admin_count 
    CHECK (role != 'super_admin' OR (SELECT COUNT(*) FROM actors WHERE role = 'super_admin' AND is_active = true) <= 3);

-- Triggers for audit logging
CREATE OR REPLACE FUNCTION audit_trigger_function()
RETURNS TRIGGER AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        INSERT INTO audit_log (entity_id, entity_type, actor_id, action, old_value, is_system_generated)
        VALUES (OLD.id, TG_TABLE_NAME, NULL, 'delete', row_to_json(OLD), true);
        RETURN OLD;
    ELSIF TG_OP = 'UPDATE' THEN
        INSERT INTO audit_log (entity_id, entity_type, actor_id, action, old_value, new_value, is_system_generated)
        VALUES (NEW.id, TG_TABLE_NAME, NULL, 'update', row_to_json(OLD), row_to_json(NEW), true);
        RETURN NEW;
    ELSIF TG_OP = 'INSERT' THEN
        INSERT INTO audit_log (entity_id, entity_type, actor_id, action, new_value, is_system_generated)
        VALUES (NEW.id, TG_TABLE_NAME, NULL, 'create', row_to_json(NEW), true);
        RETURN NEW;
    END IF;
    RETURN NULL;
END;
$$ LANGUAGE plpgsql;

-- Apply audit triggers to all main tables
CREATE TRIGGER audit_actors AFTER INSERT OR UPDATE OR DELETE ON actors
    FOR EACH ROW EXECUTE FUNCTION audit_trigger_function();

CREATE TRIGGER audit_branches AFTER INSERT OR UPDATE OR DELETE ON branches
    FOR EACH ROW EXECUTE FUNCTION audit_trigger_function();

CREATE TRIGGER audit_departments AFTER INSERT OR UPDATE OR DELETE ON departments
    FOR EACH ROW EXECUTE FUNCTION audit_trigger_function();

CREATE TRIGGER audit_sections AFTER INSERT OR UPDATE OR DELETE ON sections
    FOR EACH ROW EXECUTE FUNCTION audit_trigger_function();

CREATE TRIGGER audit_homecells AFTER INSERT OR UPDATE OR DELETE ON homecells
    FOR EACH ROW EXECUTE FUNCTION audit_trigger_function();

CREATE TRIGGER audit_attendance_records AFTER INSERT OR UPDATE OR DELETE ON attendance_records
    FOR EACH ROW EXECUTE FUNCTION audit_trigger_function();

CREATE TRIGGER audit_suspension_records AFTER INSERT OR UPDATE OR DELETE ON suspension_records
    FOR EACH ROW EXECUTE FUNCTION audit_trigger_function();

-- Initial system actor (required for bootstrapping)
INSERT INTO actors (id, username, email, role, password_hash, is_active) 
VALUES (
    '00000000-0000-0000-0000-000000000000',
    'system',
    'system@church.local',
    'system',
    '$2b$10$dummy.hash.for.system.actor',
    true
);

-- Insert initial data ownership for system actor
INSERT INTO data_ownership (entity_id, entity_type, owner_id)
VALUES (
    '00000000-0000-0000-0000-000000000000',
    'actors',
    '00000000-0000-0000-0000-000000000000'
);