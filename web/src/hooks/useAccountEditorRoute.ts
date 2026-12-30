import { useLocation, useNavigate, useSearchParams } from 'react-router';

// useAccountEditorRoute keeps editor identity in the URL and lets Back/Forward open or close it.
export function useAccountEditorRoute() {
  const [params, setParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const editingId = params.get('editAccount');
  return {
    editingId,
    openEditor: (accountId: string) => {
      const next = new URLSearchParams(params);
      next.set('editAccount', accountId);
      setParams(next, { state: { accountEditorOpened: true } });
    },
    closeEditor: () => {
      if (location.state?.accountEditorOpened) {
        void navigate(-1);
        return;
      }
      const next = new URLSearchParams(params);
      next.delete('editAccount');
      setParams(next, { replace: true });
    },
  };
}
