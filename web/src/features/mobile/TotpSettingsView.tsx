import { Check, Copy, ShieldCheck } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Notification } from '@/components/ui/Notification';
import { useTransientNotice } from '@/hooks/useTransientNotice';
import { totpStatusQueryKey, useTotpStatusQuery } from '@/hooks/useTotp';
import { confirmTotp, disableTotp, setupTotp, type TotpStatus } from '@/lib/api/auth';
import { copyToClipboard } from '@/lib/clipboard';
import './totp-settings.css';

type TotpSettingsViewProps = {
  featureEnabled: boolean;
};

// TotpSettingsView receives runtime feature state and renders signed-in TOTP setup and disable controls.
export function TotpSettingsView({ featureEnabled }: TotpSettingsViewProps) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const statusQuery = useTotpStatusQuery(featureEnabled);
  const enabled = statusQuery.data?.enabled ?? false;
  const [setupURI, setSetupURI] = useState('');
  const [setupCode, setSetupCode] = useState('');
  const [disableCode, setDisableCode] = useState('');
  const { value: status, show: setStatus, dismiss: clearStatus } = useTransientNotice('');
  const [error, setError] = useState('');
  const [isBusy, setIsBusy] = useState(false);
  const [keyCopied, setKeyCopied] = useState(false);

  // handleCopySetupKey receives no parameters and copies the authenticator secret to the clipboard
  // (the camera-less enrollment path) with brief confirmation.
  async function handleCopySetupKey() {
    const copied = await copyToClipboard(extractTotpSecret(setupURI));
    if (!copied) {
      return;
    }
    setKeyCopied(true);
    window.setTimeout(() => setKeyCopied(false), 2000);
  }

  // handleStartSetup receives no parameters and starts a pending TOTP enrollment.
  async function handleStartSetup() {
    setIsBusy(true);
    setError('');
    clearStatus();
    try {
      const setup = await setupTotp();
      setSetupURI(setup.otpauth);
      setSetupCode('');
      setStatus(t('mobile.status.totpSetupStarted'));
    } catch {
      setError(t('mobile.error.totpSetupFailed'));
    } finally {
      setIsBusy(false);
    }
  }

  // handleConfirm receives a form submit event and confirms the pending TOTP enrollment.
  async function handleConfirm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setIsBusy(true);
    setError('');
    clearStatus();
    try {
      const nextStatus = await confirmTotp(setupCode);
      queryClient.setQueryData<TotpStatus>(totpStatusQueryKey, nextStatus);
      setSetupURI('');
      setSetupCode('');
      setStatus(t('mobile.status.totpEnabled'));
    } catch {
      setError(t('mobile.error.totpConfirmFailed'));
    } finally {
      setIsBusy(false);
    }
  }

  // handleDisable receives a form submit event and disables TOTP for the signed-in account.
  async function handleDisable(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setIsBusy(true);
    setError('');
    clearStatus();
    try {
      const nextStatus = await disableTotp(disableCode);
      queryClient.setQueryData<TotpStatus>(totpStatusQueryKey, nextStatus);
      setDisableCode('');
      setStatus(t('mobile.status.totpDisabled'));
    } catch {
      setError(t('mobile.error.totpDisableFailed'));
    } finally {
      setIsBusy(false);
    }
  }

  if (!featureEnabled) {
    return null;
  }

  return (
    <article className="totpSettings settingsPanel" aria-label={t('mobile.me.totpSettings')}>
      <header>
        <span className="settingsPanelIcon" aria-hidden="true">
          <ShieldCheck size={18} />
        </span>
        <div>
          <div className="settingsPanelTitle">
            <strong>{t('mobile.me.totpSettings')}</strong>
          </div>
          <span className={`totpStatusLine ${enabled ? 'isOn' : 'isOff'}`}>
            {enabled ? t('mobile.me.totpEnabled') : t('mobile.me.totpDisabled')}
          </span>
        </div>
      </header>
      <p className="settingsPanelHint">{t('mobile.me.totpHint')}</p>

      {!enabled ? (
        <>
          <button className="mobileSecondaryButton" type="button" disabled={isBusy} onClick={handleStartSetup}>
            {t('mobile.me.startTotpSetup')}
          </button>
          {setupURI ? (
            <form className="totpForm" onSubmit={handleConfirm}>
              <div className="totpSetupKey">
                <label className="mobileField">
                  <span>{t('mobile.me.totpSetupUri')}</span>
                  <textarea readOnly value={setupURI} aria-label={t('mobile.me.totpSetupUri')} />
                </label>
                <button type="button" className="mobileSecondaryButton totpCopyKey" onClick={handleCopySetupKey}>
                  {keyCopied ? <Check size={15} aria-hidden="true" /> : <Copy size={15} aria-hidden="true" />}
                  <span role="status" aria-live="polite">
                    {keyCopied ? t('mobile.me.setupKeyCopied') : t('mobile.me.copySetupKey')}
                  </span>
                </button>
              </div>
              <label className="mobileField">
                <span>{t('mobile.me.totpCode')}</span>
                <input
                  type="text"
                  value={setupCode}
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  required
                  onChange={(event) => setSetupCode(event.target.value)}
                />
              </label>
              <button className="mobilePrimaryButton" type="submit" disabled={isBusy || !setupCode.trim()}>
                {t('mobile.me.confirmTotp')}
              </button>
            </form>
          ) : null}
        </>
      ) : (
        <form className="totpForm" onSubmit={handleDisable}>
          <label className="mobileField">
            <span>{t('mobile.me.totpCode')}</span>
            <input
              type="text"
              value={disableCode}
              inputMode="numeric"
              autoComplete="one-time-code"
              required
              onChange={(event) => setDisableCode(event.target.value)}
            />
          </label>
          <button className="mobileDangerButton" type="submit" disabled={isBusy || !disableCode.trim()}>
            {t('mobile.me.disableTotp')}
          </button>
        </form>
      )}

      {statusQuery.isError ? <p className="mobileInlineError">{t('mobile.error.totpStatusFailed')}</p> : null}
      {error ? <p className="mobileInlineError">{error}</p> : null}
      {status ? <Notification message={status} className="mobileInlineStatus" onDismiss={clearStatus} /> : null}
    </article>
  );
}

// extractTotpSecret receives an otpauth URI and returns its base32 secret, falling back
// to the full URI when the secret cannot be parsed.
function extractTotpSecret(otpauth: string): string {
  try {
    return new URL(otpauth).searchParams.get('secret') ?? otpauth;
  } catch {
    return otpauth;
  }
}
