import React from 'react';
import { Shield, Briefcase, UserCheck, Headphones } from 'lucide-react';
import { AdminRole } from '../../../core/auth/authTypes';

export interface QuickLoginRole {
  id: string;
  role: AdminRole;
  name: string;
  badge: string;
  description: string;
  icon: React.ReactNode;
}

export const QUICK_LOGIN_ROLES: QuickLoginRole[] = [
  {
    id: 'super-admin',
    role: 'SUPER_ADMIN',
    name: 'Super Admin',
    badge: 'Governance',
    description: 'Platform configuration, system masters & audit inspection',
    icon: <Shield size={16} />,
  },
  {
    id: 'ops-admin',
    role: 'OPERATIONS_ADMIN',
    name: 'Operations Admin',
    badge: 'Operations',
    description: 'Worker vetting, matching, booking triage & refunds',
    icon: <Briefcase size={16} />,
  },
  {
    id: 'verification-exec',
    role: 'VERIFICATION_EXECUTIVE',
    name: 'Verification Executive',
    badge: 'Trust & Safety',
    description: 'Worker identity review & KYC document verification',
    icon: <UserCheck size={16} />,
  },
  {
    id: 'support-exec',
    role: 'SUPPORT_EXECUTIVE',
    name: 'Support Executive',
    badge: 'Grievances',
    description: 'Customer inquiries, dispute arbitration & SLA tickets',
    icon: <Headphones size={16} />,
  },
];
