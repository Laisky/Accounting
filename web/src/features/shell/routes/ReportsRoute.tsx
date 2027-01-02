import { useBook } from '@/contexts/BookContext';
import { ReportWorkspace } from '@/features/reports/ReportWorkspace';
import { useShellChrome } from '@/features/shell/useShellChrome';

// ReportsRoute supplies the routed report dimension and display currency to the report workspace.
function ReportsRoute() {
  const { reportTab } = useShellChrome();
  const { displayCurrency, fxSnapshot, selectedBookId, setSelectedBookId } = useBook();

  return (
    <ReportWorkspace
      activeTab={reportTab}
      baseCurrency={displayCurrency}
      fxSnapshot={fxSnapshot}
      bookId={selectedBookId}
      onBookChange={setSelectedBookId}
    />
  );
}

export default ReportsRoute;
