import { isValidUuid } from '../utils/uuid';
import axios, { AxiosInstance, AxiosRequestConfig, AxiosResponse, InternalAxiosRequestConfig } from 'axios';
import { BASE_API_URL } from './endpoints';

export { BASE_API_URL };

// Default worker IDs removed — authenticated sessions must provide real user identity from JWT/storage.

function decodeBase64Url(input: string): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/=';
  const normalized = input.replace(/-/g, '+').replace(/_/g, '/');
  const str = normalized.replace(/=+$/, '');
  let output = '';
  for (let bc = 0, bs = 0, idx = 0; idx < str.length; idx++) {
    const charIndex = chars.indexOf(str.charAt(idx));
    if (charIndex === -1) continue;
    bs = bc % 4 ? bs * 64 + charIndex : charIndex;
    if (bc++ % 4) {
      output += String.fromCharCode(255 & (bs >> ((-2 * bc) & 6)));
    }
  }
  return output;
}

function parseJwtPayload(token: string | null | undefined): Record<string, any> | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.trim().split('.');
  if (parts.length !== 3) return null;
  try {
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const jsonStr = typeof atob === 'function' ? atob(base64) : decodeBase64Url(base64);
    const payload = JSON.parse(jsonStr);
    return payload && typeof payload === 'object' ? payload : null;
  } catch {
    return null;
  }
}

export const isJwtTokenExpired = (token: string | null | undefined): boolean => {
  const payload = parseJwtPayload(token);
  if (!payload) {
    if (!token || typeof token !== 'string') return true;
    return token.trim().split('.').length !== 3;
  }
  if (typeof payload.exp === 'number' && payload.exp * 1000 <= Date.now()) {
    return true;
  }
  return false;
};

/**
 * Checks whether a given string is a genuine, non-expired JWT token.
 */
export const isJwtToken = (token: string | null | undefined): boolean => {
  if (!token || typeof token !== 'string') return false;
  const trimmed = token.trim();
  if (!trimmed.startsWith('ey') || trimmed.split('.').length !== 3) return false;
  return !isJwtTokenExpired(trimmed);
};

class ApiClient {
  private instance: AxiosInstance;
  private authToken: string | null = null;
  private userId: string | null = null;
  private sessionInvalidListener: (() => void) | null = null;

  constructor() {
    this.instance = axios.create({
      baseURL: BASE_API_URL,
      timeout: 15000,
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'X-Client-App': 'HomeEase-Worker-App',
        'X-App-Platform': 'react-native',
      },
    });

    // Only a signed session token may authorize actions. A UUID is an identifier,
    // never an authentication credential; do not silently downgrade 401 responses.
    this.instance.interceptors.request.use(
      (config: InternalAxiosRequestConfig) => {
        if (isJwtToken(this.authToken)) {
          config.headers.Authorization = `Bearer ${this.authToken!.trim()}`;
        } else {
          delete config.headers.Authorization;
        }
        return config;
      },
      (error) => Promise.reject(error)
    );

    // Response Interceptor: handles token expiration / 401 / 403 cleanly
    this.instance.interceptors.response.use(
      (response: AxiosResponse) => response,
      async (error: any) => {
        // The caller must reauthenticate on 401/403. Never retry a failed request
        // using a hard-coded worker UUID or replace a valid token with an identity.
        if (error.response) {
          error.status = error.response.status;
          error.statusCode = error.response.status;
          error.data = error.response.data;
          error.details = error.response.data;
        }
        // A correctly signed token can name an account this server does not have
        // (database reset, or the app pointed at a different backend). It can never
        // recover, so end the session once. The header check ignores late responses
        // from an earlier session.
        if (
          this.authToken &&
          error.response?.status === 404 &&
          error.response.data?.error === 'USER_NOT_FOUND' &&
          error.config?.headers?.Authorization === `Bearer ${this.authToken.trim()}`
        ) {
          this.clearSession();
          this.sessionInvalidListener?.();
        }
        return Promise.reject(error);
      }
    );
  }

  /** Called when the server reports that the signed-in account does not exist. */
  public onSessionInvalid(listener: () => void): () => void {
    this.sessionInvalidListener = listener;
    return () => {
      if (this.sessionInvalidListener === listener) this.sessionInvalidListener = null;
    };
  }

  public hasSignedSession(): boolean {
    return isJwtToken(this.authToken);
  }

  public setAuthToken(token: string | null) {
    this.authToken = token;
    if (!this.userId && isJwtToken(token)) {
      const payload = parseJwtPayload(token);
      const claimId = payload?.userId || payload?.sub;
      if (typeof claimId === 'string' && isValidUuid(claimId)) {
        this.userId = claimId.trim();
      }
    }
  }

  public getAuthToken(): string | null {
    return this.authToken;
  }

  public setUserId(userId: string | null) {
    if (userId && isValidUuid(userId)) {
      this.userId = userId.trim();
    } else if (userId === null) {
      this.userId = null;
    }
  }

  public getUserId(): string | null {
    return (this.userId && isValidUuid(this.userId)) ? this.userId : null;
  }

  public clearSession() {
    this.authToken = null;
    this.userId = null;
  }

  public setBaseUrl(url: string) {
    this.instance.defaults.baseURL = url;
  }

  public getBaseUrl(): string {
    return this.instance.defaults.baseURL || BASE_API_URL;
  }

  public get<T = any>(url: string, config?: AxiosRequestConfig): Promise<AxiosResponse<T>> {
    return this.instance.get<T>(url, config);
  }

  public post<T = any>(url: string, data?: any, config?: AxiosRequestConfig): Promise<AxiosResponse<T>> {
    return this.instance.post<T>(url, data, config);
  }

  public put<T = any>(url: string, data?: any, config?: AxiosRequestConfig): Promise<AxiosResponse<T>> {
    return this.instance.put<T>(url, data, config);
  }

  public delete<T = any>(url: string, config?: AxiosRequestConfig): Promise<AxiosResponse<T>> {
    return this.instance.delete<T>(url, config);
  }

  /**
   * Multipart Form-Data file upload helper (for Worker Avatar, PAN, Aadhaar docs)
   */
  public uploadFile<T = any>(
    url: string,
    fileUri: string,
    fieldName: string = 'file',
    fileName: string = 'upload.jpg',
    mimeType: string = 'image/jpeg',
    config?: AxiosRequestConfig
  ): Promise<AxiosResponse<T>> {
    const formData = new FormData();
    formData.append(fieldName, {
      uri: fileUri,
      name: fileName,
      type: mimeType,
    } as any);

    const customHeaders: Record<string, any> = { ...((config?.headers as any) || {}) };
    delete customHeaders['Content-Type'];

    return this.instance.post<T>(url, formData, {
      ...config,
      headers: customHeaders,
      transformRequest: (data) => data,
    });
  }
}

export const apiClient = new ApiClient();
export default apiClient;
