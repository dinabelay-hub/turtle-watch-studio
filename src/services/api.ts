import { AssessmentSession } from '../types';

export const api = {
  async getSessions(): Promise<AssessmentSession[]> {
    try {
      const res = await fetch('/api/sessions');
      if (!res.ok) throw new Error('Failed to fetch sessions');
      const data = await res.json();
      return data.sessions || [];
    } catch (err) {
      console.warn('Backend fetch failed, returning local storage fallback:', err);
      const local = localStorage.getItem('adhd_research_sessions');
      return local ? JSON.parse(local) : [];
    }
  },

  async getSession(id: string): Promise<AssessmentSession | null> {
    try {
      const res = await fetch(`/api/sessions/${id}`);
      if (!res.ok) throw new Error('Failed to fetch session');
      const data = await res.json();
      return data.session || null;
    } catch {
      const sessions = await this.getSessions();
      return sessions.find(s => s.id === id) || null;
    }
  },

  async saveSession(session: AssessmentSession): Promise<AssessmentSession> {
    try {
      const res = await fetch('/api/sessions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(session),
      });
      if (!res.ok) throw new Error('Failed to save session');
      const data = await res.json();
      return data.session;
    } catch (err) {
      console.warn('Backend save failed, saving to localStorage:', err);
      const sessions = await this.getSessions();
      const existingIdx = sessions.findIndex(s => s.id === session.id);
      if (existingIdx >= 0) {
        sessions[existingIdx] = session;
      } else {
        sessions.unshift(session);
      }
      localStorage.setItem('adhd_research_sessions', JSON.stringify(sessions));
      return session;
    }
  },

  async deleteSession(id: string): Promise<boolean> {
    try {
      const res = await fetch(`/api/sessions/${id}`, { method: 'DELETE' });
      return res.ok;
    } catch {
      const sessions = await this.getSessions();
      const filtered = sessions.filter(s => s.id !== id);
      localStorage.setItem('adhd_research_sessions', JSON.stringify(filtered));
      return true;
    }
  },

  async getResearchBenchmark() {
    try {
      const res = await fetch('/api/research/benchmark');
      if (!res.ok) throw new Error('Failed to fetch benchmark');
      return await res.json();
    } catch {
      return {
        project: "Quality Aware Multimodal Explainable AI for ADHD Related Attention Screening",
        authors: ["Beamlak Addisie", "Dina Belay", "Bitanya Demissie", "Tahmina Rafat"],
        supervisor: "Dr. Abigail Copiaco",
        metrics: {
          randomForest: { roc_auc: 0.697, sensitivity: 0.755, specificity: 0.626, f1: 0.657 },
          svm: { roc_auc: 0.655, sensitivity: 0.567, specificity: 0.623, f1: 0.517 },
          logisticRegression: { roc_auc: 0.544, sensitivity: 0.505, specificity: 0.530, f1: 0.457 },
        },
      };
    }
  },

  getExportCsvUrl(): string {
    return '/api/export/csv';
  },
};
