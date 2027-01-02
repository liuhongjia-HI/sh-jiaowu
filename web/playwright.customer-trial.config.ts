import { defineConfig } from '@playwright/test';
import meeting from './playwright.meeting.config';
export default defineConfig({ ...meeting, testMatch: ['customer-trial.spec.ts', 'customers.spec.ts'], outputDir: '/tmp/starline-customer-trial-results' });
