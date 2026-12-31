import { api } from '../api/endpoints';
import { saveSession } from '../session/sessionStore';

/** Creates a session on the mock server and stores it, like the Start page does. */
export async function startTestSession(nickname = 'Heron', teamCode?: string) {
  const s = await api.createSession(nickname, teamCode);
  saveSession({
    sessionId: s.session_id,
    token: s.token,
    round: s.round,
    nickname,
    teamCode: teamCode ?? null,
  });
  return s;
}

import { matchRoutes } from 'react-router-dom';
import { routes } from '../App';

/** Every internal link on the page must lead to a real page (not the 404 route). */
export function internalLinksThatDoNotExist(container: HTMLElement): string[] {
  const bad: string[] = [];
  for (const a of container.querySelectorAll('a[href]')) {
    const href = a.getAttribute('href') ?? '';
    if (!href.startsWith('/')) continue; // external or mailto
    const path = href.split('#')[0]?.split('?')[0] || '/';
    const matches = matchRoutes(routes, path) ?? [];
    const last = matches[matches.length - 1];
    if (!last || last.route.path === '*') bad.push(href);
  }
  return bad;
}
