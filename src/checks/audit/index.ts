import type { AuditItem, Check } from '../../types';
import { accessibility } from './accessibility';
import { contactDetails } from './contact-details';
import { brokenPolicyLinks, contentChecks } from './content-item';
import { cookieBanner } from './cookie-banner';

export function auditChecks(items: AuditItem[]): Check[] {
  return [...contentChecks(items), brokenPolicyLinks(items), contactDetails, cookieBanner, accessibility];
}
