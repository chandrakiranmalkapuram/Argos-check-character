import { describe, it, expect, beforeEach } from 'vitest';
import {
  submitVoiceConfusionReport,
  searchApprovedReports,
  setTestCurrentUser,
  resetTestStore
} from '../service.ts';
import type { AuthUser } from '../types.ts';

describe('Voice Confusion Service Layer & Authentication Requirements', () => {
  const standardUser: AuthUser = {
    id: 'user-123',
    email: 'picker.chandra@store.co.uk',
    role: 'user',
    isModerator: false,
    isAdmin: false
  };

  beforeEach(() => {
    resetTestStore();
  });

  describe('Public Unauthenticated Submissions & Access Rules', () => {
    it('allows a visitor to submit a report without logging in', async () => {
      setTestCurrentUser(null); // Anonymous visitor

      const response = await submitVoiceConfusionReport({
        heard_location: '20BK',
        actual_location: '20KB',
        reason: 'headset_misrecognition',
        details: 'Submitted by public visitor without logging in.'
      });

      expect(response.success).toBe(true);
      expect(response.report).toBeDefined();
      expect(response.report?.heard_location).toBe('20BK');
      expect(response.report?.actual_location).toBe('20KB');
      expect(response.report?.user_id).toBeNull();
      expect(response.message).toContain('pending admin review');
    });

    it('ensures every new public submission receives status = pending', async () => {
      setTestCurrentUser(null);

      const response = await submitVoiceConfusionReport({
        heard_location: '30BK',
        actual_location: '30KB',
        reason: 'similar_sounding'
      });

      expect(response.success).toBe(true);
      expect(response.report?.status).toBe('pending');
    });

    it('enforces rate-limiting on anonymous public submissions from the same client', async () => {
      setTestCurrentUser(null);
      const testHash = 'test-client-public-ip-1';

      // 5 submissions should succeed
      for (let i = 1; i <= 5; i++) {
        const res = await submitVoiceConfusionReport({
          heard_location: `1${i}AA`,
          actual_location: `1${i}BB`,
          reason: 'other',
          client_hash: testHash
        });
        expect(res.success).toBe(true);
      }

      // 6th attempt should be blocked
      const blockedRes = await submitVoiceConfusionReport({
        heard_location: '99AA',
        actual_location: '99BB',
        reason: 'other',
        client_hash: testHash
      });

      expect(blockedRes.success).toBe(false);
      expect(blockedRes.error).toContain('Submission limit reached');
    });

    it('detects duplicate submissions from anonymous visitors', async () => {
      setTestCurrentUser(null);

      const res1 = await submitVoiceConfusionReport({
        heard_location: '12AB',
        actual_location: '12BA',
        reason: 'similar_sounding'
      });
      expect(res1.success).toBe(true);

      const res2 = await submitVoiceConfusionReport({
        heard_location: '  12ab  ',
        actual_location: '12ba',
        reason: 'similar_sounding'
      });
      expect(res2.success).toBe(false);
      expect(res2.is_duplicate).toBe(true);
    });

  });

  describe('Submissions While Signed In', () => {
    beforeEach(() => {
      setTestCurrentUser(standardUser);
    });

    it('holds a report from a signed-in person too, without recording who sent it', async () => {
      const response = await submitVoiceConfusionReport({
        heard_location: '20BK',
        actual_location: '20KB',
        reason: 'headset_misrecognition',
        details: 'Heard reversed letters in warehouse aisle.'
      });

      expect(response.success).toBe(true);
      expect(response.report).toBeDefined();
      expect(response.report?.status).toBe('pending');
      expect(response.report?.user_id).toBeNull();
      expect(response.report?.heard_location).toBe('20BK');
      expect(response.report?.actual_location).toBe('20KB');
      expect(response.message).toContain('pending admin review');
    });

    it('detects duplicate submissions with same normalised heard, actual and reason', async () => {
      // First submission
      const res1 = await submitVoiceConfusionReport({
        heard_location: '30CP',
        actual_location: '30PC',
        reason: 'similar_check_character',
        details: 'First submission'
      });
      expect(res1.success).toBe(true);

      // Duplicate submission (different case, extra whitespace)
      const res2 = await submitVoiceConfusionReport({
        heard_location: '  30cp  ',
        actual_location: '30pc',
        reason: 'similar_check_character',
        details: 'Second attempt with same values'
      });

      expect(res2.success).toBe(false);
      expect(res2.is_duplicate).toBe(true);
      expect(res2.error).toContain('already been submitted');
    });

    it('does NOT merge or reject reports with different actual locations for the same heard location', async () => {
      const res = await submitVoiceConfusionReport({
        heard_location: 'J7AZ',
        actual_location: 'J8AZ',
        reason: 'similar_sounding',
        details: 'Different actual shelf entirely'
      });

      expect(res.success).toBe(true);
      expect(res.report?.heard_location).toBe('J7AZ');
      expect(res.report?.actual_location).toBe('J8AZ');
    });

    it('enforces rate-limiting on excessive rapid submissions from a single user', async () => {
      // Submit 5 valid distinct reports
      for (let i = 1; i <= 5; i++) {
        const res = await submitVoiceConfusionReport({
          heard_location: `0${i}AA`,
          actual_location: `0${i}BB`,
          reason: 'other'
        });
        expect(res.success).toBe(true);
      }

      // 6th attempt from the same user should be throttled
      const resBlocked = await submitVoiceConfusionReport({
        heard_location: '99AA',
        actual_location: '99BB',
        reason: 'other'
      });

      expect(resBlocked.success).toBe(false);
      expect(resBlocked.error).toContain('Submission limit reached');
    });
  });

  describe('Public Search Interface & Visitor Access (No Sign In Required)', () => {
    it('allows public visitors to search approved reports without signing in', async () => {
      setTestCurrentUser(null); // Anonymous visitor

      const result = await searchApprovedReports({ query: 'J7AZ' });
      expect(result.reports.length).toBeGreaterThan(0);
      const match = result.reports.find(r => r.heard_location === 'J7AZ');
      expect(match).toBeDefined();
      expect(match?.actual_location).toBe('07AZ');
      expect(match?.reason).toBe('similar_sounding');
    });

    it('searches and finds the same report by ACTUAL location (e.g. 07AZ)', async () => {
      setTestCurrentUser(null);

      const result = await searchApprovedReports({ query: '07AZ' });
      expect(result.reports.length).toBeGreaterThan(0);
      const match = result.reports.find(r => r.actual_location === '07AZ');
      expect(match).toBeDefined();
      expect(match?.heard_location).toBe('J7AZ');
    });

    it('strictly returns APPROVED reports only; pending submissions are NEVER visible in public search', async () => {
      // 1. Authenticated user submits a report (defaults to pending)
      setTestCurrentUser(standardUser);
      const subRes = await submitVoiceConfusionReport({
        heard_location: '90ZZ',
        actual_location: '90ZA',
        reason: 'other'
      });
      expect(subRes.success).toBe(true);
      expect(subRes.report?.status).toBe('pending');

      // 2. Anonymous public visitor searches for the code
      setTestCurrentUser(null);
      const searchResult = await searchApprovedReports({ query: '90ZZ' });

      // Must be empty because it is not yet approved
      expect(searchResult.reports).toEqual([]);
      expect(searchResult.totalCount).toBe(0);
    });
  });
});
