import { describe, expect, it } from 'vitest';
import { contentChecks } from '../../src/checks/audit/content-item';
import { basisFor, dfeChecklist } from '../../src/checks/audit/dfe';
import { auditItems } from '../../src/checks/registry';
import { runChecks } from '../../src/checks/runner';
import { contactDetails } from '../../src/checks/audit/contact-details';
import { ctxOf, page } from '../helpers';

const item = (id: string) => auditItems.find((i) => i.id === id)!;
const school = (sector: 'maintained' | 'academy' | 'all', phase: 'primary' | 'secondary' | 'all' = 'primary') => ({ school: { name: 'S', url: 'https://school.example', group_name: '', phase, sector } });

const home = page(
  `<html><head><title>Home</title></head><body><h1>Welcome</h1>
   <a href="/uniform">Uniform</a><a href="https://reports.ofsted.gov.uk/provider/1">Ofsted report</a>
   <p>Our school, 1 High Street, Riverbridge RB1 2CD. Telephone 01234 567890, office@school.example</p></body></html>`
);
const send = page('<html><head><title>SEND</title></head><body><main><h1>SEND</h1><p>Our SENCO is Mrs A Smith.</p></main></body></html>', 'https://school.example/send');
const day = page('<html><head><title>Our day</title></head><body><main><h1>Timetable</h1><p>Pupils are in school for 32.5 hours per week.</p></main></body></html>', 'https://school.example/day');
const uniform = page('<html><head><title>Uniform</title></head><body><h1>Uniform</h1><p>Navy jumper and white polo shirt, from our supplier or any shop.</p></body></html>', 'https://school.example/uniform');

async function run(sector: 'maintained' | 'academy' | 'all') {
  const ctx = ctxOf([home, send, day, uniform], school(sector));
  return runChecks([...contentChecks(auditItems), contactDetails], ctx);
}

describe('DfE duties', () => {
  it('knows which duties are a must and which a should for each kind of school', () => {
    expect(basisFor(item('ofsted'), 'maintained')).toBe('must');
    expect(basisFor(item('ofsted'), 'academy')).toBe('should');
    expect(basisFor(item('ofsted'), 'all')).toBe('must');
    expect(basisFor(item('uniform'), 'all')).toBe('should');
    expect(basisFor(item('benchmarking'), 'academy')).toBeNull();
    expect(basisFor(item('cookies'))).toBeNull();
  });

  it('finds details inside a page, such as the SENCO and the weekly hours', async () => {
    const results = await run('maintained');
    expect(results.find((r) => r.checkId === 'audit.senco')?.status).toBe('pass');
    expect(results.find((r) => r.checkId === 'audit.opening-hours')?.urls?.[0]?.url).toBe('https://school.example/day');
  });

  it('lists what is there and what is missing', async () => {
    const list = dfeChecklist(await run('maintained'), auditItems, { phase: 'primary', sector: 'maintained' });
    const row = (id: string) => list.rows.find((r) => r.id === id);
    expect(row('uniform')).toMatchObject({ state: 'found', basis: 'should', url: 'https://school.example/uniform' });
    expect(row('ofsted')).toMatchObject({ state: 'found', basis: 'must' });
    expect(row('contact-details')).toMatchObject({ state: 'found', basis: 'must' });
    expect(row('pupil-premium')).toMatchObject({ state: 'missing', basis: 'must' });
    expect(row('phonics')?.state).toBe('missing');
    expect(row('ks4-courses')).toBeUndefined();
    expect(row('trust-documents')).toBeUndefined();
    expect(row('benchmarking')?.source.url).toContain('what-maintained-schools-must-publish-online');
    expect(row('allergy')?.source.url).toContain('allergy-safety-in-schools');
    expect(row('cookies')).toBeUndefined();
    expect(list.counts.found + list.counts.missing + list.counts.unsure).toBe(list.rows.length);
    expect(list.counts.must.total + list.counts.should.total).toBe(list.rows.length);
  });

  it('uses the academy list for academies', async () => {
    const list = dfeChecklist(await run('academy'), auditItems, { phase: 'secondary', sector: 'academy' });
    const ids = list.rows.map((r) => r.id);
    expect(ids).toContain('trust-documents');
    expect(ids).toContain('whistleblowing');
    expect(ids).not.toContain('benchmarking');
    expect(list.rows.find((r) => r.id === 'ofsted')?.basis).toBe('should');
    expect(list.rows.find((r) => r.id === 'ofsted')?.source.url).toContain('what-academies');
  });

  it('treats a missing "should" item as worth improving, not a legal gap', async () => {
    const results = await run('maintained');
    expect(results.find((r) => r.checkId === 'audit.remote-education')?.status).toBe('warn');
    expect(results.find((r) => r.checkId === 'audit.pay-gap')?.status).toBe('warn');
    expect(results.find((r) => r.checkId === 'audit.pupil-premium')?.status).toBe('fail');
  });

  it('skips duties for the other kind of school', async () => {
    const results = await run('maintained');
    expect(results.find((r) => r.checkId === 'audit.trust-documents')?.status).toBe('na');
  });
});
