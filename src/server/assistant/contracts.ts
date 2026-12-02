import { z } from 'zod';

const historyMessageSchema = z.object({
	role: z.enum(['user', 'assistant']),
	content: z.string().trim().min(1).max(4_000)
}).strict();

export const assistantChatRequestSchema = z.object({
	message: z.string().trim().min(1, '请输入问题。').max(2_000, '问题最多 2000 个字符。'),
	history: z.array(historyMessageSchema).max(10).default([]),
	locale: z.enum(['zh-CN', 'en']).default('zh-CN')
}).strict().superRefine((value, context) => {
	const historyLength = value.history.reduce((total, item) => total + item.content.length, 0);
	if (historyLength > 12_000) {
		context.addIssue({
			code: 'custom',
			path: ['history'],
			message: '对话上下文过长，请开始新对话。'
		});
	}
});

export type AssistantChatRequest = z.infer<typeof assistantChatRequestSchema>;
