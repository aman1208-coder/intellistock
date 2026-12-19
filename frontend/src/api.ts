export interface Warehouse {
  id: number;
  name: string;
  location: string;
  total_capacity: number;
  available_capacity: number;
}

export type UserRole = 'ADMIN' | 'WAREHOUSE_MANAGER' | 'STAFF';

export interface ManagedUser {
  id: number;
  username: string;
  email: string;
  role: UserRole;
  is_active: boolean;
  created_at: string;
}

export interface MemberCreateResponse extends ManagedUser {
  temporary_password?: string;
}

export interface Product {
  id: number;
  name: string;
  sku?: string;
  stock_quantity: number;
  reorder_threshold: number;
  warehouse_id: number;
  category?: string;
  unit_price?: number;
  supplier_id?: number;
}

export interface CreateProductInput {
  name: string;
  sku: string;
  category: string;
  unit_price: number;
  stock_quantity: number;
  reorder_threshold: number;
  warehouse_id: number;
  supplier_id?: number;
}

export interface BankerResources {
  capacity: number;
  dock_bays: number;
  equipment: number;
}

export interface BankerRequest {
  warehouse_id: number;
  process_id: string;
  total_resources: BankerResources;
  available_resources: BankerResources;
  max_claim: BankerResources;
  request_vector: BankerResources;
}

export interface BankerResponse {
  warehouse_id: number;
  process_id: string;
  allocated: boolean;
  available_resources: BankerResources;
  safe_sequence: string[];
}

export interface ForecastDay {
  date: string;
  predicted_demand: number;
}

export interface DemandForecast {
  product_id: number;
  sku: string;
  product_name: string;
  model: string;
  history_days: number;
  horizon_days: number;
  current_stock: number;
  average_daily_demand: number;
  demand_std_dev: number;
  lead_time_days: number;
  service_level: number;
  safety_stock: number;
  reorder_point: number;
  recommended_order_quantity: number;
  forecast_total_demand: number;
  should_reorder: boolean;
  daily_forecast: ForecastDay[];
}

export interface InventoryTransaction {
  id: number;
  product_id: number;
  warehouse_id: number;
  type: 'SALE' | 'PURCHASE';
  quantity: number;
  timestamp: string;
}

export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly payload: unknown) {
    super(message);
    this.name = 'ApiError';
  }
}

export interface PriorityJob {
  id: string;
  job_type: string;
  priority: 1 | 2 | 3;
  product_id?: number | null;
}

export interface ChatbotItem {
  product_id?: number;
  sku?: string;
  name?: string;
  warehouse_id?: number;
  stock_quantity?: number;
  reorder_threshold?: number;
  total_capacity?: number;
  available_capacity?: number;
  suggested_qty?: number;
  reason?: string;
  status?: string;
  location?: string;
}

export interface ChatbotResponse {
  answer: string;
  kind: string;
  items?: ChatbotItem[] | Record<string, unknown>;
  sources?: string[];
  classifier_confidence?: number | null;
  confidence_threshold?: number | null;
}

export interface ObservabilityStatus {
  collector: 'ebpf' | 'fallback';
  active_database: 'postgresql' | 'sqlite';
  kernel_version: string;
  probes_loaded: string[];
  probes?: ProbeStatus[];
  last_update: string | null;
  enabled: boolean;
}

export interface DbLatency {
  p50_ms: number;
  p95_ms: number;
  p99_ms: number;
  slow_query_count: number;
  threshold_ms: number;
  samples: number;
}

export interface NetworkStats {
  retransmits: number | null;
  resets: number | null;
  connection_failures: number | null;
  connection_rate: number | null;
  tcp_rtt_p95_ms: number | null;
}

export interface ProbeStatus {
  name: string;
  status: 'loaded' | 'failed';
  reason: string | null;
}

export interface SecurityEvent {
  timestamp: string;
  pid: number;
  comm: string;
  type: string;
  details: string;
  severity: 'low' | 'medium' | 'high' | 'critical';
}

export interface ObservabilityMetrics {
  collector: 'ebpf' | 'fallback';
  timestamp: string;
  cpu: {
    process_percent?: number | null;
    rss_bytes?: number | null;
    runq_p95_us?: number | null;
  };
  syscalls: {
    counts?: Record<string, number>;
    latency_histogram_log2_us?: Record<string, number>;
    p95_us?: number | null;
  };
  db_latency: DbLatency;
  network: NetworkStats;
  app_latency: {
    p50_ms: number;
    p95_ms: number;
    p99_ms: number;
    samples: number;
    routes: Record<string, { p95_ms: number; samples: number }>;
  };
  last_update: string | null;
}

export interface ObservabilityHistorySample {
  timestamp: string;
  app_request_p50_ms: number | null;
  app_request_p95_ms: number | null;
  syscalls_per_second: number | null;
  runq_p95_us: number | null;
  db_latency_p95_ms: number | null;
  tcp_retransmits: number | null;
  cpu_percent: number | null;
  security_events_count: number | null;
}

export interface BreakdownCount {
  name: string;
  count: number;
  percentage: number;
}

export interface RouteBreakdown {
  route: string;
  count: number;
  p95_ms: number | null;
  samples: number;
}

export interface ObservabilityBreakdown {
  collector: 'ebpf' | 'fallback';
  syscalls_by_name: BreakdownCount[];
  security_by_severity: BreakdownCount[];
  security_by_type: BreakdownCount[];
  requests_by_route: RouteBreakdown[];
}

export interface RecommendationItem {
  product_id: number;
  product_name: string;
  co_occurrence_count: number;
  score: number;
}

export interface RecommendationResponse {
  product_id: number;
  product_name: string;
  recommendations: RecommendationItem[];
}

export const TOKEN_STORAGE_KEY = 'intellistock_token';

export function getToken(): string {
  if (typeof window === 'undefined') {
    return '';
  }

  return localStorage.getItem(TOKEN_STORAGE_KEY) ?? '';
}

export function setToken(token: string) {
  if (typeof window === 'undefined') {
    return;
  }

  localStorage.setItem(TOKEN_STORAGE_KEY, token);
}

export function clearToken() {
  if (typeof window === 'undefined') {
    return;
  }

  localStorage.removeItem(TOKEN_STORAGE_KEY);
}

export function authHeaders(): Record<string, string> {
  const token = getToken();
  return token ? { Authorization: `Bearer ${token}` } : {};
}

export async function login(
  username: string,
  password: string,
): Promise<{ access_token: string; role: UserRole; must_change_password: boolean }> {
  const payload = await fetchJson<{
    access_token: string;
    role: UserRole;
    must_change_password: boolean;
  }>('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username, password }),
  });

  setToken(payload.access_token);
  return payload;
}

export async function changePassword(currentPassword: string, newPassword: string): Promise<void> {
  await fetchJson<{ message: string }>('/api/auth/change-password', {
    method: 'POST',
    body: JSON.stringify({
      current_password: currentPassword,
      new_password: newPassword,
    }),
  });
}

export async function register(email: string, username: string, password?: string): Promise<MemberCreateResponse> {
  return fetchJson<MemberCreateResponse>('/api/auth/register', {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify({ email, username, ...(password ? { password } : {}) }),
  });
}

export async function listManagedUsers(): Promise<ManagedUser[]> {
  return fetchJson<ManagedUser[]>('/api/users');
}

export async function setManagedUserActive(userId: number, active: boolean): Promise<ManagedUser> {
  return fetchJson<ManagedUser>(`/api/users/${userId}/${active ? 'activate' : 'deactivate'}`, {
    method: 'PATCH',
  });
}

export async function resetManagedUserPassword(userId: number): Promise<{ temporary_password: string }> {
  return fetchJson<{ temporary_password: string }>(`/api/users/${userId}/reset-password`, {
    method: 'POST',
  });
}

export async function askChatbot(question: string): Promise<ChatbotResponse> {
  return fetchJson<ChatbotResponse>('/api/chatbot/query', {
    method: 'POST',
    body: JSON.stringify({ question }),
  });
}

export async function fetchObservabilityStatus(): Promise<ObservabilityStatus> {
  return fetchJson<ObservabilityStatus>('/api/observability/status');
}

export async function fetchObservabilityMetrics(): Promise<ObservabilityMetrics> {
  return fetchJson<ObservabilityMetrics>('/api/observability/metrics');
}

export async function fetchObservabilityHistory(minutes = 10): Promise<ObservabilityHistorySample[]> {
  return fetchJson<ObservabilityHistorySample[]>(`/api/observability/history?minutes=${minutes}`);
}

export async function fetchObservabilityBreakdown(): Promise<ObservabilityBreakdown> {
  return fetchJson<ObservabilityBreakdown>('/api/observability/breakdown');
}

export async function fetchSecurityEvents(limit = 50): Promise<SecurityEvent[]> {
  return fetchJson<SecurityEvent[]>(`/api/observability/security-events?limit=${limit}`);
}

export async function fetchProductRecommendations(productId: number): Promise<RecommendationResponse> {
  return fetchJson<RecommendationResponse>(`/api/recommendations/${productId}`);
}

export const API_BASE_URL: string = import.meta.env.VITE_API_BASE_URL ?? 'http://localhost:8000';

async function readError(response: Response): Promise<{ message: string; payload: unknown }> {
  const raw = await response.text();

  if (!raw) {
    return { message: `Request failed with status ${response.status}`, payload: null };
  }

  let payload: unknown = raw;
  try {
    payload = JSON.parse(raw) as unknown;
  } catch {
    return { message: raw, payload };
  }

  if (payload && typeof payload === 'object' && 'detail' in payload) {
    const detail = payload.detail;
    if (typeof detail === 'string') {
      return { message: detail, payload };
    }

    if (detail && typeof detail === 'object' && 'message' in detail && typeof detail.message === 'string') {
      return { message: detail.message, payload };
    }

    if (Array.isArray(detail)) {
      const detailText = detail
        .map((entry) => (
          typeof entry === 'string' ? entry : typeof entry === 'object' && entry && 'msg' in entry && typeof entry.msg === 'string' ? entry.msg : ''
        ))
        .filter(Boolean)
        .join('; ');
      if (detailText) {
        return { message: detailText, payload };
      }
    }
  }

  if (payload && typeof payload === 'object') {
    if ('message' in payload && typeof payload.message === 'string' && payload.message.trim()) {
      return { message: payload.message, payload };
    }
    if ('error' in payload && typeof payload.error === 'string') {
      return { message: payload.error, payload };
    }
  }

  return { message: raw, payload };
}

export async function fetchJson<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await fetch(`${API_BASE_URL}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...authHeaders(),
      ...(options?.headers ?? {}),
    },
  });

  if (response.status === 204) {
    return undefined as T;
  }

  if (!response.ok) {
    if (response.status === 401 && getToken()) {
      clearToken();
      window.dispatchEvent(new Event('intellistock:logout'));
    }

    const error = await readError(response);
    if (response.status === 403 && isPasswordChangeRequired(error.payload)) {
      window.dispatchEvent(new Event('intellistock:password-change-required'));
    }
    throw new ApiError(error.message || `Request failed with status ${response.status}`, response.status, error.payload);
  }

  const contentType = response.headers.get('content-type') || '';
  if (!contentType.includes('application/json')) {
    return undefined as T;
  }

  return (await response.json()) as T;
}

function isPasswordChangeRequired(payload: unknown): boolean {
  if (typeof payload !== 'object' || payload === null || !('detail' in payload)) {
    return false;
  }
  const detail = payload.detail;
  return typeof detail === 'object'
    && detail !== null
    && 'code' in detail
    && detail.code === 'password_change_required';
}

export async function createProduct(data: CreateProductInput): Promise<Product> {
  return fetchJson<Product>('/api/products', {
    method: 'POST',
    body: JSON.stringify({
      ...data,
      supplier_id: data.supplier_id ?? 1,
    }),
  });
}

export async function adjustStock(
  productId: number,
  warehouseId: number,
  type: 'PURCHASE' | 'SALE',
  quantity: number,
): Promise<Record<string, unknown>> {
  return fetchJson<Record<string, unknown>>('/api/transactions', {
    method: 'POST',
    body: JSON.stringify({
      product_id: productId,
      warehouse_id: warehouseId,
      type,
      quantity,
    }),
  });
}

export async function deleteProduct(productId: number): Promise<boolean> {
  await fetchJson<void>(`/api/products/${productId}`, {
    method: 'DELETE',
  });
  return true;
}
