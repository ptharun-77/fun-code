import { Badge, Button, Card } from '@fun-code/ui';
import { Award, Check, Copy, Eye, Save } from 'lucide-react';
import { type ReactElement, useEffect, useState } from 'react';
import { getWebEnv } from '../../lib/env';

const ELEMENT_TOGGLES = [
  'Background',
  'Heading',
  'Body Text',
  'Student Name',
  'Course Name',
  'Score/Grade',
  'Date',
  'Signature',
  'QR Code',
  'Logo',
] as const;

type ElementToggleKey = (typeof ELEMENT_TOGGLES)[number];

const TEMPLATE_VARIABLES = [
  '{{STUDENT_NAME}}',
  '{{COLLEGE_NAME}}',
  '{{COURSE_NAME}}',
  '{{SCORE}}',
  '{{GRADE}}',
  '{{DATE}}',
  '{{CERT_ID}}',
  '{{VERIFICATION_URL}}',
] as const;

export interface CertificateTemplateSummary {
  id: string;
  name: string;
  heading: string;
  bodyText: string;
  issuer: string;
  signatureLabel: string;
  enabledPlaceholders?: string[];
}

export interface CertificateBuilderPageProps {
  tenantId?: string;
  accessToken?: string;
  onSaveTemplate?: (enabledElements: Record<ElementToggleKey, boolean>) => Promise<void>;
}

export function CertificateBuilderPage({
  tenantId,
  accessToken,
  onSaveTemplate,
}: CertificateBuilderPageProps = {}): ReactElement {
  const [enabled, setEnabled] = useState<Record<ElementToggleKey, boolean>>({
    Background: true,
    Heading: true,
    'Body Text': true,
    'Student Name': true,
    'Course Name': true,
    'Score/Grade': true,
    Date: true,
    Signature: true,
    'QR Code': true,
    Logo: true,
  });
  const [templates, setTemplates] = useState<CertificateTemplateSummary[]>([]);
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>('');
  const [templateHeading, setTemplateHeading] = useState('Certificate of Achievement');
  const [templateIssuer, setTemplateIssuer] = useState('FUN CODE');
  const [templateSignature, setTemplateSignature] = useState('Program Director');
  const [loadingTemplates, setLoadingTemplates] = useState(false);
  const [copiedVar, setCopiedVar] = useState<string | null>(null);
  const [saveStatus, setSaveStatus] = useState<
    { type: 'saved' | 'demo' | 'error'; text: string } | null
  >(null);

  useEffect(() => {
    if (!tenantId || !accessToken) {
      return;
    }

    const controller = new AbortController();
    setLoadingTemplates(true);

    void fetch(`${getWebEnv().apiBaseUrl}/api/v1/certificate-templates`, {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'x-tenant-id': tenantId,
      },
      signal: controller.signal,
    })
      .then(async (res) => {
        if (!res.ok) {
          throw new Error(`Failed to load templates (HTTP ${res.status}).`);
        }
        return (await res.json()) as CertificateTemplateSummary[];
      })
      .then((list) => {
        setTemplates(list);
      })
      .catch(() => {
        setTemplates([]);
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoadingTemplates(false);
        }
      });

    return () => {
      controller.abort();
    };
  }, [tenantId, accessToken]);

  function handleSelectTemplate(id: string): void {
    setSelectedTemplateId(id);
    const found = templates.find((t) => t.id === id);
    if (!found) return;
    setTemplateHeading(found.heading);
    setTemplateIssuer(found.issuer);
    setTemplateSignature(found.signatureLabel);
  }

  function toggleElement(key: ElementToggleKey): void {
    setEnabled((prev) => ({ ...prev, [key]: !prev[key] }));
  }

  function copyVariable(variable: string): void {
    try {
      void navigator.clipboard.writeText(variable);
    } catch {
      // ignore in headless/restricted contexts
    }
    setCopiedVar(variable);
    window.setTimeout(() => {
      setCopiedVar(null);
    }, 1500);
  }

  async function handleSave(): Promise<void> {
    if (!onSaveTemplate) {
      setSaveStatus({
        type: 'demo',
        text: 'Preview Only — Connect API to Save',
      });
      return;
    }
    try {
      await onSaveTemplate(enabled);
      setSaveStatus({ type: 'saved', text: 'Template Saved' });
    } catch {
      setSaveStatus({ type: 'error', text: 'Save Failed' });
    }
  }

  return (
    <main className="min-h-screen bg-fc-canvas p-4 md:p-6">
      <div className="mx-auto max-w-7xl space-y-4">
        <header className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h1 className="text-2xl font-bold text-slate-900">
              Certificate Template Builder
            </h1>
            <p className="text-sm text-slate-500">
              3-column studio — toggle elements, preview live A4 landscape, and
              copy dynamic placeholders.
            </p>
          </div>
          <div className="flex items-center gap-2">
            {loadingTemplates && <Badge variant="sky">Loading templates...</Badge>}
            {templates.length > 0 && (
              <select
                aria-label="Load existing template"
                value={selectedTemplateId}
                onChange={(e) => {
                  handleSelectTemplate(e.target.value);
                }}
                className="rounded-xl border border-fc-border bg-white px-3 py-1.5 text-xs text-slate-700"
              >
                <option value="">Load existing template...</option>
                {templates.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            )}
            {saveStatus && (
              <Badge
                variant={
                  saveStatus.type === 'saved'
                    ? 'success'
                    : saveStatus.type === 'error'
                      ? 'danger'
                      : 'warning'
                }
              >
                {saveStatus.text}
              </Badge>
            )}
          </div>
        </header>

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[240px_1fr_260px]">
          {/* Left Elements Panel */}
          <Card className="space-y-3 p-4">
            <h2 className="text-sm font-bold text-slate-900">Elements</h2>
            <div className="space-y-2">
              {ELEMENT_TOGGLES.map((key) => (
                <label
                  key={key}
                  className="flex cursor-pointer items-center justify-between rounded-lg bg-fc-canvas px-3 py-2 text-xs font-medium text-slate-700"
                >
                  <span>{key}</span>
                  <input
                    type="checkbox"
                    checked={enabled[key]}
                    onChange={() => {
                      toggleElement(key);
                    }}
                    aria-label={`Toggle ${key}`}
                  />
                </label>
              ))}
            </div>
          </Card>

          {/* Center Live Interactive A4 Certificate Preview */}
          <Card className="flex items-center justify-center bg-fc-canvas p-6">
            <div
              className={`relative flex aspect-[1.414/1] w-full max-w-2xl flex-col justify-between rounded-2xl border-4 border-fc-primary p-8 shadow-xl ${
                enabled.Background
                  ? 'bg-gradient-to-br from-white via-fc-canvas to-fc-primary-soft'
                  : 'bg-white'
              }`}
            >
              <div className="space-y-2 text-center">
                {enabled.Logo && (
                  <div className="inline-flex items-center gap-1.5 text-xs font-bold tracking-[0.2em] text-fc-primary">
                    <Award className="h-4 w-4" />
                    {templateIssuer}
                  </div>
                )}

                {enabled.Heading && (
                  <h2 className="text-2xl font-extrabold text-slate-900 md:text-3xl">
                    {templateHeading}
                  </h2>
                )}

                {enabled['Body Text'] && (
                  <p className="text-xs text-slate-500">
                    This certificate is proudly presented to
                  </p>
                )}

                {enabled['Student Name'] && (
                  <p
                    className="text-2xl font-bold md:text-3xl"
                    style={{ color: '#6C5CE7' }}
                  >
                    {'{{STUDENT_NAME}}'}
                  </p>
                )}

                {enabled['Course Name'] && (
                  <p className="text-sm font-medium text-slate-700">
                    For successfully completing{' '}
                    <strong>{'{{COURSE_NAME}}'}</strong>
                  </p>
                )}

                {enabled['Score/Grade'] && (
                  <div className="pt-1">
                    <Badge variant="success">
                      Score: {'{{SCORE}}'} • Grade: {'{{GRADE}}'}
                    </Badge>
                  </div>
                )}
              </div>

              <div className="flex items-end justify-between pt-4">
                <div className="space-y-1">
                  {enabled.Signature && (
                    <div className="w-36 border-t border-slate-400 pt-1 text-center text-[11px] font-semibold text-slate-600">
                      {templateSignature}
                    </div>
                  )}
                  {enabled.Date && (
                    <p className="text-[11px] text-slate-400">
                      Date: {'{{DATE}}'}
                    </p>
                  )}
                </div>

                {enabled['QR Code'] && (
                  <div className="flex h-16 w-16 flex-col items-center justify-center rounded-xl border-2 border-fc-primary bg-white text-[9px] font-bold text-fc-primary">
                    <span>QR</span>
                    <span>VERIFY</span>
                  </div>
                )}
              </div>

              {/* Cute Corner Mascot */}
              <div
                className="pointer-events-none absolute right-4 top-4 flex h-9 w-9 items-center justify-center rounded-full border border-amber-300 bg-amber-100"
                aria-hidden="true"
              >
                <svg width="20" height="20" viewBox="0 0 32 32" fill="none">
                  <circle cx="16" cy="16" r="12" fill="#FFB800" />
                  <circle cx="12" cy="14" r="1.8" fill="#1E293B" />
                  <circle cx="20" cy="14" r="1.8" fill="#1E293B" />
                  <path d="M12 19.5C13.5 21.5 18.5 21.5 20 19.5" stroke="#1E293B" strokeWidth="1.8" strokeLinecap="round" />
                </svg>
              </div>
            </div>
          </Card>

          {/* Right Template Variables Panel */}
          <Card className="flex flex-col justify-between gap-4 p-4">
            <div className="space-y-3">
              <h2 className="text-sm font-bold text-slate-900">
                Template Variables
              </h2>
              <p className="text-xs text-slate-500">
                Click any variable to copy its placeholder.
              </p>

              <div className="space-y-1.5">
                {TEMPLATE_VARIABLES.map((variable) => (
                  <button
                    key={variable}
                    type="button"
                    onClick={() => {
                      copyVariable(variable);
                    }}
                    className="flex w-full items-center justify-between rounded-lg border border-fc-border bg-fc-canvas px-3 py-2 font-mono text-[11px] text-fc-primary hover:bg-fc-primary-soft"
                  >
                    <span>{variable}</span>
                    {copiedVar === variable ? (
                      <Check className="h-3.5 w-3.5 text-fc-success" />
                    ) : (
                      <Copy className="h-3.5 w-3.5 text-slate-400" />
                    )}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-2 border-t border-fc-border pt-3">
              <Button variant="secondary" size="sm" className="w-full">
                <Eye className="h-4 w-4" />
                Preview
              </Button>
              <Button
                variant="primary"
                size="sm"
                className="w-full"
                onClick={() => {
                  void handleSave();
                }}
              >
                <Save className="h-4 w-4" />
                Save Template
              </Button>
            </div>
          </Card>
        </div>
      </div>
    </main>
  );
}
