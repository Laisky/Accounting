import { apiRequest } from '@/lib/apiClient';
import type { components } from '@/lib/api/generated/schema';

type Schemas = components['schemas'];

export type ImportPreviewBatch = Schemas['ImportPreviewBatch'];
export type ImportApplyResponse = Schemas['ImportApplyResponse'];
export type ImportAccountPlan = Schemas['ImportAccountPlan'];
export type ImportTransferLegMappings = Record<string, Schemas['TransferLegs']>;

export type ImportApplyOptions = {
  batch: ImportPreviewBatch;
  bookId: string;
  subjectMappings?: Record<string, string>;
  accountMappings?: Record<string, string>;
  transferLegMappings?: ImportTransferLegMappings;
  readyOnly?: Schemas['ImportApplyRequest']['readyOnly'];
  signal?: AbortSignal;
};

// previewWacaiImport receives a CSV or XLSX file and uploads it to the Wacai preview API.
export async function previewWacaiImport(file: File, signal?: AbortSignal): Promise<ImportPreviewBatch> {
  const form = new FormData();
  form.append('file', file);

  return apiRequest<ImportPreviewBatch>('/api/v1/imports/wacai/preview', { method: 'POST', body: form, signal });
}

// Fetch the complete persisted-account plan independently of bounded preview samples.
export async function planWacaiImportAccounts(
  batch: ImportPreviewBatch,
  bookId: string,
  accountMappings: Record<string, string>,
  signal?: AbortSignal,
  transferLegMappings?: ImportTransferLegMappings,
  review?: { group: string; page: number },
): Promise<ImportAccountPlan> {
  const body: Schemas['ImportAccountPlanRequest'] = {
    sourceHash: batch.sourceHash,
    accountMappings,
    transferLegMappings,
    reviewGroup: review?.group,
    reviewPage: review?.page,
  };
  return apiRequest<ImportAccountPlan>(
    `/api/v1/books/${encodeURIComponent(bookId)}/imports/${encodeURIComponent(batch.id)}/account-plan`,
    { method: 'POST', body, signal },
  );
}

// applyWacaiImport receives a book and preview batch fingerprint, then commits mapped rows into ledger entries.
export async function applyWacaiImport(options: ImportApplyOptions): Promise<ImportApplyResponse> {
  const body: Schemas['ImportApplyRequest'] = { sourceHash: options.batch.sourceHash, readyOnly: options.readyOnly };
  if (options.subjectMappings && Object.keys(options.subjectMappings).length > 0) {
    body.subjectMappings = options.subjectMappings;
  }

  if (options.accountMappings && Object.keys(options.accountMappings).length > 0)
    body.accountMappings = options.accountMappings;
  if (options.transferLegMappings && Object.keys(options.transferLegMappings).length > 0)
    body.transferLegMappings = options.transferLegMappings;

  return apiRequest<ImportApplyResponse>(
    `/api/v1/books/${encodeURIComponent(options.bookId)}/imports/${encodeURIComponent(options.batch.id)}/apply`,
    {
      method: 'POST',
      body,
      signal: options.signal,
    },
  );
}
