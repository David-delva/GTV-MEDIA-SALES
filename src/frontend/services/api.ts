// =============================================================================
// GTV Media Sales — Couche service API (client HTTP centralisé)
// POURQUOI centraliser : un seul endroit pour gérer le token JWT,
// les erreurs réseau, et le baseURL. Aucun composant ne fait de fetch direct.
// =============================================================================

import { useAuthStore } from '../store/authStore';

const BASE_URL = import.meta.env.VITE_API_URL ?? '/api';

async function request<T>(
  path: string,
  options: RequestInit = {}
): Promise<{ data: T; status: number }> {
  const token = localStorage.getItem('gtv_token');

  const res = await fetch(`${BASE_URL}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...options.headers,
    },
  });

  const responseText = await res.text();
  let body: { data?: T; error?: { code?: string; message?: string } } = {};
  if (responseText) {
    try {
      body = JSON.parse(responseText) as typeof body;
    } catch {
      if (res.ok) {
        throw new ApiError('INVALID_RESPONSE', 'Réponse invalide du serveur', res.status);
      }
    }
  }

  // 206 = mode dégradé → on laisse passer, le composant gère l'avertissement
  if (!res.ok && res.status !== 206) {
    if (res.status === 401) {
      useAuthStore.getState().logout();
      if (typeof window !== 'undefined' && window.location.pathname !== '/login') {
        window.location.replace('/login');
      }
    }
    throw new ApiError(
      body.error?.code ?? 'UNKNOWN',
      body.error?.message ?? `La requête a échoué (${res.status}).`,
      res.status
    );
  }

  return { data: body.data as T, status: res.status };
}

export class ApiError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly status: number
  ) {
    super(message);
  }
}

// ── Formats ──────────────────────────────────────────────────────────────────

export interface FormatDto {
  id: string;
  code: string;
  label: string;
  category: string;
  durationSec: number | null;
}

export const formatsApi = {
  list: () => request<FormatDto[]>('/formats'),
};

// ── Rate Cards ────────────────────────────────────────────────────────────────

export interface RateCardLineDto {
  id: string;
  formatId: string;
  daypart: string;
  channel: string;
  grossPrice: number;
  discountMaxPct: number;
  currency: string;
  isNegotiable: boolean;
}

export interface ActiveRateCardDto {
  id: string;
  name: string;
  validFrom: string;
  lines: RateCardLineDto[];
}

export interface AdminRateCardDto {
  id: string;
  name: string;
  validFrom: string;
  validTo: string | null;
  status: 'DRAFT' | 'ACTIVE' | 'ARCHIVED';
  isDefault: boolean;
  createdAt: string;
  lines: RateCardLineDto[];
}

export const rateCardsApi = {
  getActive: () => request<ActiveRateCardDto>('/rate-cards/active'),
  listAdmin: () => request<AdminRateCardDto[]>('/admin/rate-cards'),
  create: (payload: { name: string; validFrom: string; validTo?: string }) =>
    request<{ id: string }>('/rate-cards', { method: 'POST', body: JSON.stringify(payload) }),
  addLine: (rateCardId: string, payload: {
    formatId: string;
    daypart: string;
    channel: string;
    grossPrice: number;
    discountMaxPct: number;
    currency: string;
    isNegotiable: boolean;
  }) => request<RateCardLineDto>(`/admin/rate-cards/${rateCardId}/lines`, {
    method: 'POST',
    body: JSON.stringify(payload),
  }),
  updateLine: (rateCardId: string, lineId: string, payload: {
    formatId: string;
    daypart: string;
    channel: string;
    grossPrice: number;
    discountMaxPct: number;
    currency: string;
    isNegotiable: boolean;
  }) => request<RateCardLineDto>(`/admin/rate-cards/${rateCardId}/lines/${lineId}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  }),
  deleteLine: (rateCardId: string, lineId: string) =>
    request<never>(`/admin/rate-cards/${rateCardId}/lines/${lineId}`, { method: 'DELETE' }),
  activate: (id: string) =>
    request<never>(`/rate-cards/${id}/activate`, { method: 'PATCH' }),
  setDefault: (id: string) =>
    request<never>(`/rate-cards/${id}/default`, { method: 'PATCH' }),
  unpublish: (id: string) =>
    request<never>(`/rate-cards/${id}/unpublish`, { method: 'PATCH' }),
  archive: (id: string) =>
    request<never>(`/rate-cards/${id}/archive`, { method: 'PATCH' }),
};

// ── Scoring ───────────────────────────────────────────────────────────────────

export interface ScoringBatchRequestItem {
  formatId: string;
  daypart: import('../../types').Daypart;
  channel: string;
  rateCardId?: string;
}

export interface ScoredOptionDto {
  option: ScoringBatchRequestItem;
  scoring: import('../../types').ScoringResult;
}

export const scoringApi = {
  batch: (
    options: ScoringBatchRequestItem[],
    targetSegment: string,
    rateCardId?: string
  ) =>
    request<ScoredOptionDto[]>('/scoring/batch', {
      method: 'POST',
      body: JSON.stringify({ options, targetSegment, rateCardId }),
    }),
};

// ── Audience ──────────────────────────────────────────────────────────────────

export const audienceApi = {
  segments: (formatId: string, daypart: string, channel: string) =>
    request<string[]>(
      `/audience/segments?formatId=${formatId}&daypart=${daypart}&channel=${channel}`
    ),

  // Segments disponibles tous formats confondus pour un projet
  allSegments: (rateCardId: string) =>
    request<string[]>(`/audience/segments/all?rateCardId=${rateCardId}`),
};

// ── Projects ──────────────────────────────────────────────────────────────────

export interface ClientDto {
  id: string;
  name: string;
  sector: string | null;
}

export const clientsApi = {
  list: () => request<ClientDto[]>('/clients'),
  listAdmin: () => request<AdminClientDto[]>('/admin/clients'),
  create: (payload: { name: string; sector: string | null }) =>
    request<AdminClientDto>('/admin/clients', { method: 'POST', body: JSON.stringify(payload) }),
  update: (id: string, payload: { name: string; sector: string | null }) =>
    request<AdminClientDto>(`/admin/clients/${id}`, { method: 'PATCH', body: JSON.stringify(payload) }),
  setActive: (id: string, isActive: boolean) =>
    request<{ id: string; isActive: boolean }>(`/admin/clients/${id}/active`, {
      method: 'PATCH',
      body: JSON.stringify({ isActive }),
    }),
};

export interface AdminClientDto extends ClientDto {
  isActive: boolean;
  createdAt: string;
}

export interface ProjectDto {
  id: string;
  reference: string;
  title: string;
  clientId: string;
  clientName: string;
  status: string;
  campaignStart: string | null;
  campaignEnd: string | null;
  budgetTarget: number | null;
  rateCardId: string;
  scoringSnapshot: unknown | null;
  updatedAt: string;
}

export interface ProjectFollowUpDto {
  id: string;
  projectId: string;
  note: string;
  dueDate: string;
  completedAt: string | null;
  createdAt: string;
  projectTitle?: string;
  projectReference?: string;
}

export const projectsApi = {
  list:   ()           => request<ProjectDto[]>('/projects'),
  getOne: (id: string) => request<ProjectDto>(`/projects/${id}`),
  update: (id: string, payload: {
    title: string;
    clientId: string;
    campaignStart: string | null;
    campaignEnd: string | null;
    budgetTarget: number | null;
  }) => request<{ id: string }>(`/projects/${id}`, { method: 'PATCH', body: JSON.stringify(payload) }),
  updateStatus: (id: string, status: string) =>
    request<{ id: string; status: string }>(`/projects/${id}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    }),
  create: (payload: {
    title: string;
    clientId: string;
    campaignStart?: string;
    campaignEnd?: string;
    budgetTarget?: number;
  }) => request<{ id: string }>('/projects', { method: 'POST', body: JSON.stringify(payload) }),

  submit: (id: string, scoringSnapshot: unknown) =>
    request<never>(`/projects/${id}/submit`, {
      method: 'POST',
      body: JSON.stringify({ scoringSnapshot }),
    }),
};

export const projectFollowUpsApi = {
  list: () => request<ProjectFollowUpDto[]>('/projects/follow-ups'),
  listForProject: (projectId: string) =>
    request<ProjectFollowUpDto[]>(`/projects/${projectId}/follow-ups`),
  create: (projectId: string, payload: { note: string; dueDate: string }) =>
    request<ProjectFollowUpDto>(`/projects/${projectId}/follow-ups`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  setCompleted: (projectId: string, followUpId: string, completed: boolean) =>
    request<{ id: string; completed: boolean }>(`/projects/${projectId}/follow-ups/${followUpId}`, {
      method: 'PATCH',
      body: JSON.stringify({ completed }),
    }),
};

// ── Administration ────────────────────────────────────────────────────────────

export interface AdminUserDto {
  id: string;
  email: string;
  name: string;
  role: import('../../api/types').UserRole;
  isActive: boolean;
  createdAt: string;
}

export const adminUsersApi = {
  list: () => request<AdminUserDto[]>('/admin/users'),
  create: (payload: { email: string; name: string; role: AdminUserDto['role']; password: string }) =>
    request<AdminUserDto>('/admin/users', { method: 'POST', body: JSON.stringify(payload) }),
  setActive: (id: string, isActive: boolean) =>
    request<{ id: string; isActive: boolean }>(`/admin/users/${id}/active`, {
      method: 'PATCH',
      body: JSON.stringify({ isActive }),
    }),
  setRole: (id: string, role: AdminUserDto['role']) =>
    request<{ id: string; role: AdminUserDto['role'] }>(`/admin/users/${id}/role`, {
      method: 'PATCH',
      body: JSON.stringify({ role }),
    }),
  resetPassword: (id: string, password: string) =>
    request<{ id: string }>(`/admin/users/${id}/password`, {
      method: 'PATCH',
      body: JSON.stringify({ password }),
    }),
};

// ── Espace visiteur public ────────────────────────────────────────────────────

export interface VisitorCatalogLine {
    rateCardId: string;
    rateCardName: string;
    formatId: string;
    formatLabel: string;
    category: string;
    durationSec: number | null;
    daypart: string;
    channel: string;
    grossPrice: number;
    discountMaxPct: number;
    currency: string;
}

export interface VisitorCatalogDto {
    rateCards: Array<{ id: string; name: string; validFrom: string }>;
    lines: VisitorCatalogLine[];
    segments: string[];
}

export interface VisitorRequestPayload {
    rateCardId: string | null;
    emailVerification: { challengeId: string; token: string };
    brief: {
      objective: string;
      targetSegment: string | null;
      budgetHT: number | null;
      periodStart: string | null;
      periodEnd: string | null;
      sectorCode: string | null;
    };
    contact: {
      companyName: string;
      fullName: string;
      firstName: string | null;
      lastName: string | null;
      email: string;
      phone: string | null;
      city: string | null;
      consentMarketing: boolean;
      saveProfile: boolean;
    };
    selections: Array<{
      rateCardId: string;
      formatId: string;
      daypart: string;
      channel: string;
      quantity: number;
    }>;
    message: string | null;
}

export interface VisitorTrackedRequest {
    reference: string;
    status: string;
    submittedAt: string;
    brief: VisitorRequestPayload['brief'];
    latestQuote?: { id: string; number: string | null; version: number; status: string; totalHT: number; totalTTC: number; currency: string; validUntil: string | null } | null;
    plan: Array<Omit<VisitorRequestPayload['selections'][number], 'rateCardId'> & {
      rateCardId?: string;
      formatLabel: string;
      rateCardName?: string;
      grossPriceUnit: number;
      grossTotal: number;
      currency: string;
    }>;
}

export interface VisitorInboxItem extends VisitorTrackedRequest {
  objective: string | null;
  companyName: string;
  fullName: string;
  email: string;
  phone: string | null;
}

export interface VisitorEmailStartDto {
  challengeId: string;
  message: string;
}

export interface VisitorEmailVerifyDto {
  email: string;
  isExisting: boolean;
  profile: {
    fullName: string;
    companyName: string;
    phone: string | null;
    city: string | null;
  } | null;
  verificationToken: string;
}

export const visitorApi = {
    catalog: () => request<VisitorCatalogDto>('/public/catalog'),
    startEmailVerification: (email: string) =>
      request<VisitorEmailStartDto>('/public/email/start', {
        method: 'POST',
        body: JSON.stringify({ email }),
      }),
    verifyEmailCode: (challengeId: string, code: string) =>
      request<VisitorEmailVerifyDto>('/public/email/verify', {
        method: 'POST',
        body: JSON.stringify({ challengeId, code }),
      }),
    score: (
      rateCardId: string | null,
      targetSegment: string | null,
      options: Array<ScoringBatchRequestItem & { rateCardId: string }>
    ) => request<ScoredOptionDto[]>('/public/scoring/batch', {
      method: 'POST',
      body: JSON.stringify({ rateCardId, targetSegment, options }),
    }),
    submit: (payload: VisitorRequestPayload) =>
      request<{ reference: string; trackingToken: string }>('/public/quote-requests', {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
    track: (token: string) =>
      request<VisitorTrackedRequest>(`/public/quote-requests/${encodeURIComponent(token)}`),
    inbox: () => request<VisitorInboxItem[]>('/visitor/quote-requests'),
    updateStatus: (reference: string, status: string) =>
      request<{ reference: string; status: string }>(
        `/visitor/quote-requests/${encodeURIComponent(reference)}/status`,
        { method: 'PATCH', body: JSON.stringify({ status }) }
      ),
    decideQuote: (token: string, quoteId: string, decision: 'ACCEPTED' | 'REFUSED', reason?: string) =>
      request<{ reference: string; quoteId: string; status: string }>(
        `/public/quotes/${encodeURIComponent(token)}/decision`,
        { method: 'POST', body: JSON.stringify({ quoteId, decision, reason }) }
      ),
};

// ── Inventaire publicitaire ──────────────────────────────────────────────────

export interface InventoryRateLineDto {
  id: string;
  rateCardId: string;
  rateCardName: string;
  formatId: string;
  formatLabel: string;
  category: string;
  channel: string;
  daypart: string;
  grossPrice: number;
  currency: string;
  supportId: string | null;
  supportLabel: string;
}

export interface InventoryProgramDto {
  id: string;
  label: string;
  supportId: string;
  supportLabel: string;
}

export interface InventoryScheduleSlotDto {
  id: string;
  programId: string;
  daypart: string;
  startTime: string | null;
  endTime: string | null;
  days: string[];
}

export interface InventoryReferenceDataDto {
  rateLines: InventoryRateLineDto[];
  programs: InventoryProgramDto[];
  slots: InventoryScheduleSlotDto[];
}

export interface InventorySlotDto {
  id: string;
  rateCardLineId: string;
  programId: string | null;
  slotId: string | null;
  serviceDate: string;
  startTime: string;
  endTime: string;
  capacity: number;
  reservedUnits: number;
  availableUnits: number;
  status: 'OPEN' | 'CLOSED';
  notes: string | null;
  formatLabel: string;
  category: string;
  rateCardName: string;
  channel: string;
  daypart: string;
  grossPrice: number;
  currency: string;
  supportLabel: string;
  programLabel: string | null;
}

export interface InventoryReservationDto {
  id: string;
  inventorySlotId: string;
  quoteRequestId: string;
  quantity: number;
  status: 'HELD' | 'CONFIRMED' | 'EXPIRED';
  expiresAt: string | null;
  notes: string | null;
  reference: string;
  companyName: string;
  serviceDate: string;
  startTime: string;
  endTime: string;
  formatLabel: string;
  supportLabel: string;
}

export const inventoryApi = {
  referenceData: () => request<InventoryReferenceDataDto>('/inventory/reference-data'),
  slots: (from: string, to: string, status?: 'OPEN' | 'CLOSED') => {
    const params = new URLSearchParams({ from, to });
    if (status) params.set('status', status);
    return request<InventorySlotDto[]>(`/inventory/slots?${params.toString()}`);
  },
  createSlot: (payload: {
    rateCardLineId: string;
    programId: string | null;
    slotId: string | null;
    serviceDate: string;
    startTime: string;
    endTime: string;
    capacity: number;
    notes: string | null;
  }) => request<{ id: string }>('/inventory/slots', {
    method: 'POST',
    body: JSON.stringify(payload),
  }),
  updateSlot: (id: string, payload: { capacity: number; status: 'OPEN' | 'CLOSED'; notes: string | null }) =>
    request<{ id: string; capacity: number; status: string }>(`/inventory/slots/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  reservations: () => request<InventoryReservationDto[]>('/inventory/reservations'),
  createReservation: (slotId: string, payload: { reference: string; quantity: number; notes: string | null }) =>
    request<{ id: string }>(`/inventory/slots/${slotId}/reservations`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateReservation: (id: string, status: 'CONFIRMED' | 'RELEASED') =>
    request<{ id: string; status: string }>(`/inventory/reservations/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    }),
};

// ── Tableau de bord décisionnel ──────────────────────────────────────────────

export interface ExecutiveDashboardDto {
  period: { from: string; to: string };
  currency: string;
  kpis: {
    acceptedAmountHT: number;
    sentPipelineHT: number;
    acceptedQuotes: number;
    sentQuotes: number;
    quoteConversionRate: number;
    requestsTotal: number;
    requestsPending: number;
    projectsWon: number;
    projectsOpen: number;
    inventoryCapacity: number;
    inventoryReserved: number;
    inventoryAvailable: number;
    inventoryOccupancyRate: number;
    inventoryOpenSlots: number;
    inventoryClosedSlots: number;
  };
  monthlyTrend: Array<{ month: string; acceptedAmountHT: number }>;
  topClients: Array<{ name: string; acceptedAmountHT: number; acceptedQuotes: number }>;
  commercialPerformance: Array<{
    name: string;
    sentQuotes: number;
    acceptedQuotes: number;
    acceptedAmountHT: number;
  }>;
  quoteStatuses: Array<{ status: string; count: number }>;
  inventoryBySupport: Array<{
    label: string;
    capacity: number;
    reserved: number;
    available: number;
    occupancyRate: number;
  }>;
}

export const executiveDashboardApi = {
  overview: (from: string, to: string) => {
    const params = new URLSearchParams({ from, to });
    return request<ExecutiveDashboardDto>(`/executive-dashboard/overview?${params.toString()}`);
  },
};


// ── Pipeline commercial et devis PDF ─────────────────────────────────────────

export interface QuoteWorkflowDto {
  id: string;
  reference: string;
  status: string;
  submittedAt: string | null;
  firstReplyAt: string | null;
  slaDueAt: string | null;
  nextFollowUpAt: string | null;
  objective: string | null;
  brief: Record<string, unknown>;
  plan: Array<{
    formatId: string;
    formatLabel: string;
    channel: string;
    daypart: string;
    quantity: number;
    grossPriceUnit: number;
    grossTotal: number;
    discountMaxPct?: number;
    currency: string;
  }>;
  assignedTo: string | null;
  assigneeName: string | null;
  companyName: string;
  city: string | null;
  fullName: string;
  email: string;
  phone: string | null;
  responseOverdue: boolean;
  followUpOverdue: boolean;
  latestQuote: {
    id: string;
    number: string | null;
    version: number;
    status: string;
    totalHT: number;
    totalTTC: number;
    currency: string;
    validUntil: string | null;
  } | null;
}

export interface QuotePipelineMetrics {
  total: number;
  unassigned: number;
  overdueResponses: number;
  overdueFollowUps: number;
  activeQuotes: number;
  won: number;
  lost: number;
}

export interface QuoteActivityDto {
  id: string;
  type: string;
  fromStatus: string | null;
  toStatus: string | null;
  note: string | null;
  metadata: unknown;
  actorName: string | null;
  createdAt: string;
}

export interface QuoteFollowUpDto {
  id: string;
  reference: string;
  companyName: string;
  note: string;
  dueAt: string;
  automatic: boolean;
  assigneeName: string | null;
}

export interface CommercialUserDto {
  id: string;
  name: string;
  email: string;
  role: string;
}

export interface QuoteVersionDto {
  id: string;
  number: string | null;
  version: number;
  status: string;
  totalHT: number;
  totalTTC: number;
  tvaRate: number;
  currency: string;
  validUntil: string | null;
  createdAt: string;
  approvedAt: string | null;
  sentAt: string | null;
}

export interface CommercialTargetDto {
  userId: string;
  name: string;
  targetWonCount: number;
  targetAmountHT: number;
  wonCount: number;
  wonAmountHT: number;
  monthStart: string;
}

export interface CreatedQuoteDto {
  id: string;
  number: string;
  version: number;
  totalHT: number;
  totalTTC: number;
  tvaRate: number;
  currency: string;
  validUntil: string;
  status: string;
}

export const quoteWorkflowApi = {
  list: (search = '') => request<{ items: QuoteWorkflowDto[]; metrics: QuotePipelineMetrics }>(
    `/commercial/pipeline${search ? `?search=${encodeURIComponent(search)}` : ''}`
  ),
  users: () => request<CommercialUserDto[]>('/commercial/pipeline/users'),
  quoteVersions: (reference: string) => request<QuoteVersionDto[]>(`/commercial/pipeline/${encodeURIComponent(reference)}/quotes`),
  targets: (monthStart?: string) => request<CommercialTargetDto[]>(`/commercial/pipeline/targets${monthStart ? `?month=${encodeURIComponent(monthStart)}` : ''}`),
  setTarget: (userId: string, payload: { monthStart: string; targetWonCount: number; targetAmountHT: number }) =>
    request<CommercialTargetDto>(`/commercial/pipeline/targets/${userId}`, { method: 'PUT', body: JSON.stringify(payload) }),
  updateStatus: (reference: string, status: string, note?: string) =>
    request<{ reference: string; status: string }>(`/commercial/pipeline/${encodeURIComponent(reference)}/status`, {
      method: 'PATCH', body: JSON.stringify({ status, note }),
    }),
  assign: (reference: string, assignedTo: string) =>
    request<{ reference: string; assignedTo: string }>(`/commercial/pipeline/${encodeURIComponent(reference)}/assignment`, {
      method: 'PATCH', body: JSON.stringify({ assignedTo }),
    }),
  activities: (reference: string) =>
    request<QuoteActivityDto[]>(`/commercial/pipeline/${encodeURIComponent(reference)}/activities`),
  addActivity: (reference: string, note: string) =>
    request<QuoteActivityDto>(`/commercial/pipeline/${encodeURIComponent(reference)}/activities`, {
      method: 'POST', body: JSON.stringify({ note }),
    }),
  followUps: () => request<QuoteFollowUpDto[]>('/commercial/follow-ups'),
  createFollowUp: (reference: string, dueAt: string, note: string) =>
    request<QuoteFollowUpDto>(`/commercial/pipeline/${encodeURIComponent(reference)}/follow-ups`, {
      method: 'POST', body: JSON.stringify({ dueAt, note }),
    }),
  completeFollowUp: (id: string) =>
    request<{ id: string; reference: string; completed: boolean }>(`/commercial/follow-ups/${id}/complete`, { method: 'PATCH' }),
  createQuote: (reference: string, payload: { discounts: number[]; validityDays: number; conditions: string | null }) =>
    request<CreatedQuoteDto>(`/commercial/pipeline/${encodeURIComponent(reference)}/quotes`, {
      method: 'POST', body: JSON.stringify(payload),
    }),
  approveQuote: (id: string) => request<{ id: string; status: string }>(`/commercial/quotes/${id}/approve`, { method: 'POST' }),
  sendQuote: (id: string) => request<{ id: string; status: string }>(`/commercial/quotes/${id}/send`, { method: 'POST' }),
};

export async function downloadQuotePdf(id: string, publicToken?: string): Promise<void> {
  const token = localStorage.getItem('gtv_token');
  const path = publicToken
    ? `/public/quotes/${encodeURIComponent(publicToken)}/${encodeURIComponent(id)}/pdf`
    : `/commercial/quotes/${encodeURIComponent(id)}/pdf`;
  const response = await fetch(`${BASE_URL}${path}`, {
    headers: !publicToken && token ? { Authorization: `Bearer ${token}` } : {},
  });
  if (!response.ok) {
    let message = `Impossible de télécharger le devis (${response.status}).`;
    try {
      const body = await response.json() as { error?: { message?: string } };
      message = body.error?.message ?? message;
    } catch { /* PDF endpoints may return an empty error body. */ }
    throw new ApiError('QUOTE_PDF_DOWNLOAD_FAILED', message, response.status);
  }
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `devis-${id}.pdf`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
