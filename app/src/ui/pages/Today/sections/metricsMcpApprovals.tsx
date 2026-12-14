import type { SectionMeta } from '../../../lib/collect';
import { McpApprovalCards } from '../../../components/connect/McpApprovalCards';

/** MCP changes waiting for approval (DECISIONS §23), shown at the top of Today only while there are some. */
export const section: SectionMeta = { id: 'mcp-approvals', title: 'Waiting for approval', order: 5 };

export default function McpApprovalsSection() {
  return <McpApprovalCards />;
}
