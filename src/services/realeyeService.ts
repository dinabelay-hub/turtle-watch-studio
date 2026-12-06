/**
 * RealEye.io API Service & Plug-and-Play Integration Helper
 * Communicates with RealEye.io Cloud API (v2.6 & v1) via secure backend proxy
 */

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
  private static cachedToken: string = '';

  public static setStoredToken(token: string) {
    this.cachedToken = token.trim();
    if (typeof window !== 'undefined') {
      try {
        localStorage.setItem('realeye_api_token', this.cachedToken);
      } catch (e) {
        console.warn(e);
      }
    }
  }

  public static getStoredToken(): string {
    if (this.cachedToken) return this.cachedToken;
    if (typeof window !== 'undefined') {
      try {
        this.cachedToken = localStorage.getItem('realeye_api_token') || '';
      } catch (e) {
        console.warn(e);
      }
    }
    return this.cachedToken;
  }

  /**
   * Verifies the RealEye API Token against realeye.io Cloud API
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
      const response = await fetch('/api/realeye/verify', {
        headers: {
          'Authorization': `Bearer ${activeToken}`,
        },
      });

      const data = await response.json();
      if (data.connected) {
        this.setStoredToken(activeToken);
      }
      return data;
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
      const response = await fetch('/api/realeye/studies', {
        headers: {
          'Authorization': `Bearer ${activeToken}`,
        },
      });
      const data = await response.json();
      return data;
    } catch (err: any) {
      return { success: false, studies: [], error: err.message };
    }
  }

  /**
   * Fetches raw gaze export from RealEye study
   */
  public static async downloadStudyResults(studyId: string, token?: string): Promise<{ success: boolean; csvText?: string; error?: string }> {
    const activeToken = token ? token.trim() : this.getStoredToken();
    try {
      const response = await fetch(`/api/realeye/studies/${encodeURIComponent(studyId)}/results`, {
        headers: {
          'Authorization': `Bearer ${activeToken}`,
        },
      });

      if (!response.ok) {
        const errJson = await response.json().catch(() => ({}));
        return { success: false, error: errJson.error || `HTTP ${response.status}` };
      }

      const csvText = await response.text();
      return { success: true, csvText };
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
