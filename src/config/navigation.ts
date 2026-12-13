import {
  Bot,
  Briefcase,
  ClipboardCheck,
  DatabaseBackup,
  FileText,
  FlaskConical,
  FolderOpen,
  type LucideIcon,
} from 'lucide-react';

export interface NavItemConfig {
  href: string;
  label: string;
  mobileLabel: string;
  hint: string;
  icon: LucideIcon;
  primaryMobile: boolean;
}

export const NAV_ITEMS: NavItemConfig[] = [
  {
    href: '/',
    label: "Today's Work & Upload",
    mobileLabel: 'Today',
    hint: 'See urgent shop visits today & upload any FDA portal PDF or photo',
    icon: ClipboardCheck,
    primaryMobile: true,
  },
  {
    href: '/fbos',
    label: 'Shop Folders',
    mobileLabel: 'Shops',
    hint: 'Every shop folder holds all PDFs, Notices, Answers & Photos in 1 click',
    icon: FolderOpen,
    primaryMobile: true,
  },
  {
    href: '/documents',
    label: 'Make Notice / Form',
    mobileLabel: 'Forms',
    hint: 'Create Sec 32 Notices, Panchnamas, Form V-A & Reports ready to print',
    icon: FileText,
    primaryMobile: true,
  },
  {
    href: '/samples',
    label: 'Food Samples',
    mobileLabel: 'Samples',
    hint: 'Track Dispatch, 14-day Lab Report, Sec 77 Bar & sample cost',
    icon: FlaskConical,
    primaryMobile: false,
  },
  {
    href: '/cases',
    label: 'Court & AO Cases',
    mobileLabel: 'Cases',
    hint: 'Track DO sanctions, hearing dates, penalties & 1-year limits',
    icon: Briefcase,
    primaryMobile: false,
  },
  {
    href: '/agent',
    label: 'Smart Assistant',
    mobileLabel: 'Helper',
    hint: 'Ask questions about any shop/PDF or turn voice notes into formal text',
    icon: Bot,
    primaryMobile: true,
  },
  {
    href: '/reports',
    label: 'Excel & Google Drive',
    mobileLabel: 'Backup',
    hint: 'Download Monthly MIS Excel, auto-save to Google Drive & Sample guide',
    icon: DatabaseBackup,
    primaryMobile: true,
  },
];
