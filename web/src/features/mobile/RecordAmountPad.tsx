import { Calculator, Check, Delete, X } from 'lucide-react';
import { useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { appendAmountKey, calculateMoneyExpression } from './recordEntryUtils';

type Props = {
  value: string;
  target: string;
  currency: string;
  canSave: boolean;
  saveLabel?: string;
  onKeyPress: (key: string) => void;
  onApply: (value: string) => void;
  onSave: () => void;
};

const numberKeys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '.', '0'];
const calculatorKeys = [
  'clear',
  'backspace',
  '/',
  '*',
  '7',
  '8',
  '9',
  '-',
  '4',
  '5',
  '6',
  '+',
  '1',
  '2',
  '3',
  '=',
  '.',
  '0',
];
const symbols: Record<string, string> = { '/': '÷', '*': '×', '-': '−' };
const operatorHints: Record<string, string> = {
  '/': 'divide',
  '*': 'multiply',
  '-': 'subtract',
  '+': 'add',
  '.': 'decimal',
};

export function RecordAmountPad({ value, target, currency, canSave, saveLabel, onKeyPress, onApply, onSave }: Props) {
  const { t } = useTranslation();
  const [expression, setExpression] = useState<string | null>(null);
  const isOpen = expression !== null;
  const result = isOpen ? calculateMoneyExpression(expression) : null;
  const valid = result !== null;
  const targetText = [target, currency].filter(Boolean).join(' · ');

  function press(key: string) {
    if (key === '=') {
      if (valid) setExpression(result);
      return;
    }
    if (key === 'clear') setExpression('0');
    else if (key === 'backspace') setExpression((current) => current?.slice(0, -1) || '0');
    else setExpression((current) => appendAmountKey(current ?? '0', key));
  }

  function handleKeyboard(event: KeyboardEvent<HTMLElement>) {
    if (!isOpen) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      setExpression(null);
    } else if (event.key === 'Backspace') {
      event.preventDefault();
      press('backspace');
    } else if (/^[0-9.+*/=-]$/.test(event.key)) {
      event.preventDefault();
      press(event.key);
    }
  }

  return (
    <section
      className={`calculatorPad${isOpen ? ' calculatorPadExpanded' : ''}`}
      aria-label={t('mobile.record.calculator')}
      onKeyDown={handleKeyboard}
    >
      {isOpen ? (
        <>
          <div className="recordPadHeader">
            <Calculator size={18} aria-hidden="true" />
            <strong>{t('mobile.record.calculator')}</strong>
            <span className="recordPadTarget">{targetText}</span>
            <button
              className="recordPadClose"
              type="button"
              aria-label={t('mobile.record.closeCalculator')}
              onClick={() => setExpression(null)}
            >
              <X size={18} />
            </button>
          </div>
          <div className="calculatorDisplay" aria-live="polite">
            <small>
              {expression.replaceAll('*', ' × ').replaceAll('/', ' ÷ ').replaceAll('+', ' + ').replaceAll('-', ' − ')}
            </small>
            <output aria-label={t('common.amount')}>{result ?? '—'}</output>
          </div>
          <div className="calculatorGrid calculatorGridOpen">
            {calculatorKeys.map((key) => (
              <button
                key={key}
                type="button"
                data-action-hint={operatorHints[key] ? t('common.actionHints.' + operatorHints[key]) : undefined}
                aria-label={
                  key === 'clear'
                    ? t('mobile.record.clearAmount')
                    : key === 'backspace'
                      ? t('mobile.record.backspace')
                      : key === '='
                        ? t('mobile.record.applyCalculation')
                        : key
                }
                className={
                  key === '='
                    ? 'recordEqualKey'
                    : key === '0'
                      ? 'recordZeroKey'
                      : key === 'clear' || key === 'backspace'
                        ? 'recordOperatorLite'
                        : /^[+*/-]$/.test(key)
                          ? 'recordOperatorKey'
                          : ''
                }
                onClick={() => press(key)}
              >
                {key === 'backspace' ? <Delete size={19} /> : key === 'clear' ? 'AC' : (symbols[key] ?? key)}
              </button>
            ))}
          </div>
          <button
            className="recordSaveKey"
            type="button"
            aria-label={t('mobile.record.useCalculatorResult')}
            disabled={!valid}
            onClick={() => {
              if (valid) {
                onApply(result);
                setExpression(null);
              }
            }}
          >
            <Check size={17} aria-hidden="true" />
            {t('mobile.record.useResult')}
          </button>
        </>
      ) : (
        <>
          <div className="recordPadHeader">
            <span>{t('mobile.record.editingAmount')}</span>
            <strong>{targetText}</strong>
          </div>
          <div className="calculatorGrid recordNumberGrid">
            {numberKeys.map((key) => (
              <button
                key={key}
                type="button"
                data-action-hint={key === '.' ? t('common.actionHints.decimal') : undefined}
                className={key === '.' ? 'recordDotKey' : `recordNumberKey${key}`}
                onClick={() => onKeyPress(key)}
              >
                {key}
              </button>
            ))}
            <button
              type="button"
              className="recordDeleteKey"
              aria-label={t('mobile.record.backspace')}
              onClick={() => onKeyPress('backspace')}
            >
              <Delete size={23} />
            </button>
            <button
              type="button"
              className="calculatorToggleKey"
              aria-label={t('mobile.record.openCalculator')}
              onClick={() => setExpression(value || '0')}
            >
              <Calculator size={23} aria-hidden="true" />
              <span>{t('mobile.record.calculator')}</span>
            </button>
          </div>
          <button className="recordSaveKey" type="button" disabled={!canSave} onClick={onSave}>
            <Check size={17} aria-hidden="true" />
            {saveLabel ?? t('mobile.record.save')}
          </button>
        </>
      )}
    </section>
  );
}
