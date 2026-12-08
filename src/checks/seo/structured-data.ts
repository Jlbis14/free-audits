import type { Check } from '../../types';
import { fail, livePages, pass, warn } from '../helpers';

const SCHOOL_TYPES = ['School', 'EducationalOrganization', 'CollegeOrUniversity', 'ElementarySchool', 'HighSchool', 'MiddleSchool', 'Preschool', 'SecondarySchool'];

export const structuredData: Check = {
  id: 'seo.structured-data',
  module: 'seo',
  category: 'technical',
  title: 'School structured data',
  severity: 'medium',
  run: (ctx) => {
    const pages = livePages(ctx);
    const invalid = pages.filter((p) => p.schemaTypes.includes('invalid-json-ld'));
    const hit = pages.find((p) => p.schemaTypes.some((t) => SCHOOL_TYPES.includes(t)));
    if (invalid.length) return fail('Some structured data cannot be read.', 'Correct the JSON-LD syntax on the listed pages.', invalid.map((p) => ({ url: p.url })));
    if (hit) return pass('School structured data was found.');
    return warn('No School or EducationalOrganization markup was found.', 'Add JSON-LD with the School type to the home page, including name, address, telephone and logo.');
  }
};
