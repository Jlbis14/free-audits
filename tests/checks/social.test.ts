// Brief P0.2: a channel or page link is a presence; an embedded video, a share button or a login link is not.
import { describe, expect, it } from 'vitest';
import { socialChecks } from '../../src/checks/social';
import { ctxOf, page } from '../helpers';

const get = (id: string) => socialChecks.find((c) => c.id === id)!;

describe('social media presence', () => {
  it('a home page that only embeds one YouTube video: channel = false, embed = true (acceptance)', async () => {
    const home = page('<html><body><h1>Home</h1><iframe src="https://www.youtube.com/embed/abc123"></iframe></body></html>');
    const ctx = ctxOf([home]);
    const channel = await get('social.youtube.channel').run(ctx);
    const embed = await get('social.youtube.embed').run(ctx);
    expect(channel.evidence).toMatchObject({ profile: false, embed: true });
    expect(channel.status).toBe('warn');
    expect(embed.evidence).toMatchObject({ embed: true });
    expect(embed.status).toBe('pass');
  });

  it('counts a channel link in the footer and says where it was', async () => {
    const home = page('<html><body><h1>Home</h1><footer><a href="https://www.youtube.com/@ourschool" aria-label="YouTube"></a></footer></body></html>');
    const r = await get('social.youtube.channel').run(ctxOf([home]));
    expect(r.status).toBe('pass');
    expect(r.evidence).toMatchObject({ profile: true, where: 'home-footer' });
  });

  it.each(['https://www.youtube.com/channel/UC123', 'https://www.youtube.com/c/OurSchool', 'https://www.youtube.com/user/ourschool'])('treats %s as a channel', async (href) => {
    const home = page(`<html><body><a href="${href}">YouTube</a></body></html>`);
    expect((await get('social.youtube.channel').run(ctxOf([home]))).status).toBe('pass');
  });

  it.each(['https://www.youtube.com/watch?v=abc', 'https://youtu.be/abc', 'https://www.youtube.com/shorts/abc'])('treats %s as a video, not a channel', async (href) => {
    const home = page(`<html><body><a href="${href}">Watch our film</a></body></html>`);
    expect((await get('social.youtube.channel').run(ctxOf([home]))).evidence).toMatchObject({ profile: false, embed: true });
  });

  it('does not count share buttons or login links as a presence', async () => {
    const home = page(`<html><body>
      <a href="https://www.facebook.com/sharer/sharer.php?u=https://school.example/">Share</a>
      <a href="https://twitter.com/intent/tweet?text=hi">Tweet</a>
      <a href="https://www.facebook.com/login.php">Log in</a>
      <a href="https://www.linkedin.com/sharing/share-offsite/?url=x">Share</a></body></html>`);
    const ctx = ctxOf([home]);
    for (const id of ['social.facebook.page', 'social.x.profile', 'social.linkedin.page']) {
      const r = await get(id).run(ctx);
      expect(r.status).toBe('warn');
      expect(r.evidence).toMatchObject({ profile: false });
    }
  });

  it('tells a Facebook page from an embedded post', async () => {
    const page1 = page('<html><body><footer><a href="https://www.facebook.com/OurSchoolPage">Facebook</a></footer></body></html>');
    expect((await get('social.facebook.page').run(ctxOf([page1]))).status).toBe('pass');
    const page2 = page('<html><body><iframe src="https://www.facebook.com/plugins/post.php?href=x"></iframe></body></html>');
    const ctx2 = ctxOf([page2]);
    expect((await get('social.facebook.page').run(ctx2)).evidence).toMatchObject({ profile: false, embed: true });
  });

  it('prefers the home page header and footer over other key pages', async () => {
    const home = page('<html><body><h1>Home</h1></body></html>');
    const other = page('<html><body><a href="https://www.instagram.com/ourschool/">Instagram</a></body></html>', 'https://school.example/contact');
    const r = await get('social.instagram.profile').run(ctxOf([home, other]));
    expect(r.evidence).toMatchObject({ profile: true, where: 'key-page' });
    expect(r.home_value).toBe('false');
  });

  it('is never scored', () => {
    expect(socialChecks.every((c) => c.scored === false)).toBe(true);
  });
});
