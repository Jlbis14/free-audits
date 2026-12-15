import items from '../../config/audit-items.json';
import type { AuditItem, Check } from '../types';
import { auditChecks } from './audit';
import { seoChecks } from './seo';
import { socialChecks } from './social';

// Set at build time to restrict a build to one module, for example "audit".
declare const ONLY_MODULE: string | undefined;
export const onlyModule = typeof ONLY_MODULE === 'undefined' ? '' : ONLY_MODULE;

export const auditItems = items as AuditItem[];

export function allChecks(extra: AuditItem[] = auditItems): Check[] {
  return onlyModule === 'audit' ? auditChecks(extra) : [...seoChecks, ...auditChecks(extra), ...socialChecks];
}
