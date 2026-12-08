import type { Check } from '../../types';
import { fail, livePages, pass, warn } from '../helpers';

const PHONE = /(tel:|\b0\d{3,4}[\s-]?\d{3}[\s-]?\d{3,4}\b|\b01\d{3}\s?\d{6}\b|\+44[\s\d]{9,12})/i;
const EMAIL = /([a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}|mailto:)/i;
const POSTCODE = /\b[A-Z]{1,2}\d[A-Z\d]?\s?\d[A-Z]{2}\b/;

export const contactDetails: Check = {
  id: 'audit.contact-details',
  module: 'audit',
  category: 'statutory',
  title: 'Contact details',
  severity: 'critical',
  run: (ctx) => {
    const text = livePages(ctx).map((p) => p.text).join(' ');
    const missing = [
      PHONE.test(text) ? '' : 'telephone number',
      EMAIL.test(text) ? '' : 'email address',
      POSTCODE.test(text) ? '' : 'postal address'
    ].filter(Boolean);
    if (!missing.length) return pass('Telephone, email and postal address were all found.');
    if (missing.length === 3) return fail('No contact details were found.', 'Publish the school address, telephone number and email address, with the name of the headteacher.');
    return warn(`Missing: ${missing.join(' and ')}.`, 'Publish the school address, telephone number and email address on the contact page and in the footer.');
  }
};
