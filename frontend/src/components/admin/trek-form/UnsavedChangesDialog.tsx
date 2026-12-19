import { TrekDialog } from './TrekDialog';
import { PRIMARY_BTN, SECONDARY_BTN } from './styles';

interface UnsavedChangesDialogProps {
  onStay: () => void;
  onLeave: () => void;
}

export function UnsavedChangesDialog({ onStay, onLeave }: UnsavedChangesDialogProps) {
  return (
    <TrekDialog
      title="Leave without saving?"
      closeLabel="Keep editing"
      onClose={onStay}
      footer={
        <>
          <button type="button" onClick={onLeave} className={SECONDARY_BTN}>
            Leave without saving
          </button>
          <button type="button" onClick={onStay} className={PRIMARY_BTN}>
            Keep editing
          </button>
        </>
      }
    >
      <p className="text-sm text-admin-gray-800">
        This trek has changes that are not saved. If you leave now, they are lost.
      </p>
    </TrekDialog>
  );
}
