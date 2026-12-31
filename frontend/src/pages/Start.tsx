import { useMutation } from '@tanstack/react-query';
import { useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../api/endpoints';
import { ApiError, isServerUnavailable } from '../api/errors';
import { SERVER_UNAVAILABLE } from '../lib/serverStatus';
import { clearSession, saveSession, useSession } from '../session/sessionStore';
import { NICKNAME_MAX, normaliseTeamCode, validateStartForm, type StartFormErrors } from '../lib/validation';

function describeError(e: unknown): string {
  if (isServerUnavailable(e)) return `${SERVER_UNAVAILABLE} Your nickname and team code are kept. Try again in a moment.`;
  if (e instanceof ApiError) {
    if (e.status === 422) return 'The server did not accept those details. Check the nickname and team code.';
    if (e.status === 429) return 'Too many requests. Please wait a few seconds and try again.';
  }
  return 'Something went wrong. Please try again.';
}

export default function Start() {
  const navigate = useNavigate();
  const existing = useSession();
  const [nickname, setNickname] = useState('');
  const [teamCode, setTeamCode] = useState('');
  const [errors, setErrors] = useState<StartFormErrors>({});
  const nicknameRef = useRef<HTMLInputElement>(null);
  const teamRef = useRef<HTMLInputElement>(null);

  const mutation = useMutation({
    mutationFn: () => api.createSession(nickname.trim(), teamCode || null),
    onSuccess: (s) => {
      saveSession({
        sessionId: s.session_id,
        token: s.token,
        round: s.round,
        nickname: nickname.trim(),
        teamCode: teamCode || null,
      });
      void navigate(`/review/${s.session_id}`);
    },
  });

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    submit();
  }

  /** Creating a session is never retried automatically: only a button press sends it again. */
  function submit() {
    if (mutation.isPending) return;
    const found = validateStartForm(nickname, teamCode);
    setErrors(found);
    if (found.nickname) return nicknameRef.current?.focus();
    if (found.teamCode) return teamRef.current?.focus();
    mutation.mutate();
  }

  return (
    <div className="start">
      <h1 className="h1 start__title">Start reviewing</h1>
      <p className="lede start__lede">
        You will check a set of AI-written claim summaries against the original bills. Some contain a planted
        mistake. At the end you see which ones you caught.
      </p>

      {existing && (
        <div className="banner start__existing" data-testid="existing-session">
          <p>
            You already have a session as <strong>{existing.nickname}</strong>.
          </p>
          <div className="start__existing-actions">
            <Link className="btn btn--primary" to={`/review/${existing.sessionId}`}>
              Continue
            </Link>
            <button type="button" className="btn" onClick={clearSession}>
              Forget it and start fresh
            </button>
          </div>
        </div>
      )}

      <form className="card card--pad start__form" onSubmit={onSubmit} noValidate>
        <div className="field">
          <label htmlFor="nickname">Nickname</label>
          <input
            id="nickname"
            ref={nicknameRef}
            className="input"
            type="text"
            autoComplete="off"
            maxLength={NICKNAME_MAX + 10}
            value={nickname}
            onChange={(e) => setNickname(e.target.value)}
            aria-invalid={errors.nickname ? true : undefined}
            aria-describedby={`nickname-hint${errors.nickname ? ' nickname-error' : ''}`}
          />
          <p className="hint" id="nickname-hint">
            Please do not use your real name. A nickname is enough ({NICKNAME_MAX} characters at most).
          </p>
          {errors.nickname && (
            <p className="field-error" id="nickname-error">
              {errors.nickname}
            </p>
          )}
        </div>

        <div className="field">
          <label htmlFor="team">
            Team code <span className="muted">(optional)</span>
          </label>
          <input
            id="team"
            ref={teamRef}
            className="input"
            type="text"
            autoComplete="off"
            value={teamCode}
            onChange={(e) => setTeamCode(normaliseTeamCode(e.target.value))}
            aria-invalid={errors.teamCode ? true : undefined}
            aria-describedby={`team-hint team-note${errors.teamCode ? ' team-error' : ''}`}
          />
          <p className="hint" id="team-hint">
            Friends who use the same code can see which of you covers for the other.
          </p>
          <p className="hint" id="team-note">
            Anyone with this code can see your nickname and which errors you caught.
          </p>
          {errors.teamCode && (
            <p className="field-error" id="team-error">
              {errors.teamCode}
            </p>
          )}
        </div>

        {mutation.isError && (
          <div className="banner banner--warn" role="alert" data-testid="start-error">
            <span>{describeError(mutation.error)}</span>{' '}
            <button type="button" className="btn btn--ghost" onClick={submit}>
              Try again
            </button>
          </div>
        )}

        <button type="submit" className="btn btn--primary btn--lg" disabled={mutation.isPending}>
          {mutation.isPending ? 'Starting…' : 'Start Round 1'}
        </button>
      </form>
    </div>
  );
}
