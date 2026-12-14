/** Query hooks for the Jobs tab (DECISIONS §28). Every read lists the tables it depends on. */
import type { CommandInput, CommandOutput } from '@shared/commands';
import { useCommandMutation, useCommandQuery } from '../lib/query';

/** Tables behind the briefing / Jobs Today (any change refreshes it). */
export const JOB_TABLES = [
  'job_applications',
  'job_opportunities',
  'job_conversations',
  'job_messages',
  'job_needs_you',
  'job_profile_questions',
  'job_submissions',
  'job_connections',
  'job_claims',
  'job_activity',
  'job_setup_steps',
  'job_policy_versions',
  'job_profile_versions',
  'mcp_approvals',
];

export type JobBriefing = CommandOutput<'get_job_briefing'>;
export type JobApplication = CommandOutput<'list_job_applications'>[number];
export type JobApplicationFull = CommandOutput<'get_job_application'>;
export type JobDocument = JobApplicationFull['documents'][number];
export type JobSubmission = JobApplicationFull['submissions'][number];
export type JobConversationRow = CommandOutput<'list_job_conversations'>[number];
export type NeedsYouItem = JobBriefing['needsYou'][number];
export type JobPolicy = CommandOutput<'get_job_policy'>;
export type JobProfile = CommandOutput<'get_job_profile'>;

export const useJobBriefing = () =>
  useCommandQuery('get_job_briefing', {}, { entities: JOB_TABLES, refetchInterval: 60_000 });

export const useJobApplicationsList = (input: CommandInput<'list_job_applications'> = {}) =>
  useCommandQuery('list_job_applications', input, { entities: ['job_applications'] });

export const useJobApplication = (id: string | null) =>
  useCommandQuery(
    'get_job_application',
    { id: id ?? '' },
    { entities: JOB_TABLES.concat('job_documents', 'job_description_snapshots'), enabled: !!id },
  );

export const useJobOpportunity = (id: string | null) =>
  useCommandQuery(
    'get_job_opportunity',
    { id: id ?? '' },
    { entities: ['job_opportunities', 'job_applications', 'job_description_snapshots'], enabled: !!id },
  );

export const useJobConversations = (input: CommandInput<'list_job_conversations'> = {}) =>
  useCommandQuery('list_job_conversations', input, { entities: ['job_conversations', 'job_messages'] });

export const useJobDocument = (id: string | null) =>
  useCommandQuery('get_job_document', { id: id ?? '' }, { entities: ['job_documents'], enabled: !!id });

export const useJobProfile = (version?: number) =>
  useCommandQuery('get_job_profile', version === undefined ? {} : { version }, {
    entities: ['job_profile_versions', 'job_profile_questions'],
  });
export const useJobPolicy = (version?: number) =>
  useCommandQuery('get_job_policy', version === undefined ? {} : { version }, {
    entities: ['job_policy_versions'],
  });
export const useJobPolicyVersions = () =>
  useCommandQuery('list_job_policy_versions', {}, { entities: ['job_policy_versions'] });
export const useProfileQuestions = () =>
  useCommandQuery('list_profile_questions', { status: 'open' }, { entities: ['job_profile_questions'] });
export const useJobAnswers = () => useCommandQuery('list_job_answers', {}, { entities: ['job_answers'] });
export const useJobConnections = () =>
  useCommandQuery('list_job_connections', {}, { entities: ['job_connections'] });
export const useJobSetupSteps = () =>
  useCommandQuery('list_job_setup_steps', {}, { entities: ['job_setup_steps', 'preferences'] });
export const useSetupGuide = () =>
  useCommandQuery('get_setup_guide', {}, { entities: ['preferences'], refetchInterval: 15_000 });

export const useUpdateApplication = () => useCommandMutation('update_job_application');
export const useDecideApproval = () => useCommandMutation('decide_mcp_approval');
