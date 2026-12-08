/**
 * RealEye.io API Service & Plug-and-Play Integration Helper
 * Communicates with RealEye.io Cloud API (v2.6 & v1) via secure backend proxy
 */

import { apiFetch } from './api';

export interface RealEyeStudySummary {
  id: string;
  name: string;
  status?: string;
  participantsCount?: number;
  createdAt?: string;
}

export interface RealEyeVerifyResponse {
  success: boolean;
  connected: boolean;
  message?: string;
  error?: string;
  studiesCount?: number;
  studies?: RealEyeStudySummary[];
}

export class RealEyeService {
  // Held strictly in JS memory for the active session (never persisted to localStorage)
  private static cachedToken: string = '';

  public static setStoredToken(token: string) {
    this.cachedToken = token.trim();
  }

  public static getStoredToken(): string {
    return this.cachedToken;
  }

  /**
   * Verifies the RealEye API Token against realeye.io Cloud API via authenticated backend proxy
   */
  public static async verifyConnection(token?: string): Promise<RealEyeVerifyResponse> {
    const activeToken = token ? token.trim() : this.getStoredToken();
    if (!activeToken) {
      return {
        success: false,
        connected: false,
        error: 'No API token provided. Please enter your supervisor’s or free trial token.',
      };
    }

    try {
      const response = await apiFetch('/api/realeye/studies', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ apiToken: activeToken }),
      });

      const data = await response.json().catch(() => ({}));
      if (response.ok) {
        this.setStoredToken(activeToken);
        const studies = Array.isArray(data.studies) ? data.studies : [];
        return {
          success: true,
          connected: true,
          studiesCount: studies.length,
          studies,
        };
      }
      return {
        success: false,
        connected: false,
        error: data.error || `RealEye API returned HTTP ${response.status}`,
      };
    } catch (err: any) {
      return {
        success: false,
        connected: false,
        error: `Connection check failed: ${err.message}`,
      };
    }
  }

  /**
   * Fetches the list of studies created under the RealEye account
   */
  public static async getStudies(token?: string): Promise<{ success: boolean; studies: RealEyeStudySummary[]; error?: string }> {
    const activeToken = token ? token.trim() : this.getStoredToken();
    try {
      const response = await apiFetch('/api/realeye/studies', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ apiToken: activeToken }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        return { success: false, studies: [], error: data.error || `HTTP ${response.status}` };
      }
      return { success: true, studies: Array.isArray(data.studies) ? data.studies : [] };
    } catch (err: any) {
      return { success: false, studies: [], error: err.message };
    }
  }

  /**
   * Fetches study metadata/results via authenticated backend proxy
   */
  public static async downloadStudyResults(studyId: string, token?: string): Promise<{ success: boolean; csvText?: string; error?: string }> {
    const activeToken = token ? token.trim() : this.getStoredToken();
    try {
      const response = await apiFetch('/api/realeye/study-data', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ apiToken: activeToken, studyId }),
      });

      if (!response.ok) {
        const errJson = await response.json().catch(() => ({}));
        return { success: false, error: errJson.error || `HTTP ${response.status}` };
      }

      const text = await response.text();
      return { success: true, csvText: text };
    } catch (err: any) {
      return { success: false, error: err.message };
    }
  }

  /**
   * Generates a direct participant test URL for RealEye web runner
   */
  public static buildParticipantTestUrl(studyId: string, participantId: string): string {
    const cleanStudyId = studyId.trim() || 'study_ud_adhd_2026';
    const cleanToken = participantId.trim() || `P-${Date.now().toString(36).toUpperCase()}`;
    return `https://app.realeye.io/test/${cleanStudyId}/?token=${cleanToken}`;
  }
}
