import { DEPLOYMENT_MODE, REMOTE_CONFIG } from '../../config';

export const isFileMode = DEPLOYMENT_MODE === 'FILE';

export const isAgentAssistantEnabled = !isFileMode && REMOTE_CONFIG.agent_assistant.enabled;
