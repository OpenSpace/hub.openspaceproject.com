import { DragEvent, useEffect, useState } from 'react';
import { matchesAccept } from '../utils/fileAccept';

interface UseFileDropOptions {
  accept: string;
  disabled?: boolean;
  onDrop: (file: File) => void;
  // Called with the dropped file when it doesn't match `accept`
  onReject: (file: File) => void;
}

// Drag-and-drop handlers to spread onto a file picker, so a file can be dropped onto it as well
// as chosen by clicking. `dragging` is true while a file is held over the picker
export const useFileDrop = ({ accept, disabled, onDrop, onReject }: UseFileDropOptions) => {
  const [dragging, setDragging] = useState(false);

  const hasFiles = (event: DragEvent) => event.dataTransfer.types.includes('Files');

  const dropProps = {
    onDragOver: (event: DragEvent<HTMLElement>) => {
      if (disabled || !hasFiles(event)) {
        return;
      }
      // Without this the browser refuses the drop and opens the file in the tab instead
      event.preventDefault();
      event.dataTransfer.dropEffect = 'copy';
      setDragging(true);
    },
    onDragLeave: (event: DragEvent<HTMLElement>) => {
      // Moving over the picker's own children also fires dragleave on it
      if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
        setDragging(false);
      }
    },
    onDrop: (event: DragEvent<HTMLElement>) => {
      if (disabled || !hasFiles(event)) {
        return;
      }
      event.preventDefault();
      setDragging(false);
      const file = event.dataTransfer.files[0];
      if (!file) {
        return;
      }
      if (matchesAccept(file, accept)) {
        onDrop(file);
      } else {
        onReject(file);
      }
    },
  };

  return { dragging, dropProps };
};

// While mounted, stops a file dropped outside every drop target from being opened in the tab,
// which would navigate away and lose whatever was entered on the page
export const useBlockStrayFileDrops = () => {
  useEffect(() => {
    const block = (event: globalThis.DragEvent) => {
      // Drop targets that accept the file have already handled the event
      if (event.defaultPrevented || !event.dataTransfer?.types.includes('Files')) {
        return;
      }
      event.preventDefault();
      // Shows the "not allowed" cursor rather than suggesting the file can be dropped here
      event.dataTransfer.dropEffect = 'none';
    };
    window.addEventListener('dragover', block);
    window.addEventListener('drop', block);
    return () => {
      window.removeEventListener('dragover', block);
      window.removeEventListener('drop', block);
    };
  }, []);
};
