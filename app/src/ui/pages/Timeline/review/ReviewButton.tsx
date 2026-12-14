import { useNavigate } from 'react-router-dom';
import { BarChart3 } from 'lucide-react';
import { Button } from '../../../components/ui/button';

/**
 * "Review" entry point for the Timeline week view (SPEC §12.6). The Timeline page (plan domain) renders it in its
 * header and passes the visible week/day.
 */
export function ReviewButton({ period = 'week', start }: { period?: 'day' | 'week'; start?: string }) {
  const navigate = useNavigate();
  const qs = new URLSearchParams({ period, ...(start ? { start } : {}) });
  return (
    <Button
      variant="secondary"
      size="sm"
      data-testid="timeline-review"
      onClick={() => navigate(`/timeline/review?${qs}`)}
    >
      <BarChart3 /> Review
    </Button>
  );
}
