export const NICKNAME_MAX = 20;
export const TEAM_CODE_PATTERN = /^[A-Z0-9]{4,12}$/;

export interface StartFormErrors {
  nickname?: string;
  teamCode?: string;
}

/** Upper-cases and removes anything that cannot be in a team code. */
export function normaliseTeamCode(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12);
}

export function validateStartForm(nickname: string, teamCode: string): StartFormErrors {
  const errors: StartFormErrors = {};
  const name = nickname.trim();
  if (name.length === 0) errors.nickname = 'Enter a nickname.';
  else if (name.length > NICKNAME_MAX) errors.nickname = `Use ${NICKNAME_MAX} characters or fewer.`;
  if (teamCode !== '' && !TEAM_CODE_PATTERN.test(teamCode)) {
    errors.teamCode = 'A team code is 4 to 12 letters or numbers, or leave it empty.';
  }
  return errors;
}
