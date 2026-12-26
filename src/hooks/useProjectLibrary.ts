import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
} from 'react';
import type { ExportScale } from '../lib/engineExporters.ts';
import {
  clampFps,
  EMPTY_FRAME_HISTORY,
  type FrameHistoryState,
} from '../lib/frameStore.ts';
import {
  getDefaultProjectLibrary,
  hydrateProjectToWorkspace,
  serializeWorkspaceToProject,
  type SavedSpriteProject,
} from '../lib/projectLibrary.ts';
import { DEFAULT_ACTION_LABEL } from '../lib/prompts.ts';
import type {
  GameView,
  GenerationMode,
  GridSize,
  PixelPipelineConfig,
  SourceInput,
  SpriteFrameItem,
  StageRenderMode,
  StageWorkspaceTab,
} from '../types.ts';

export interface UseProjectLibraryArgs {
  source: SourceInput | null;
  hasAnySprite: boolean;
  displayFrames: SpriteFrameItem[];
  displayActionLabel: string;
  view: GameView;
  gridSize: GridSize;
  fps: number;
  exportScale: ExportScale;
  generationMode: GenerationMode;
  pipelineConfig: PixelPipelineConfig;
  rawFramesRef: MutableRefObject<
    Record<string, { base64: string; mimeType: string } | undefined>
  >;
  beginWorkspaceLoad: () => number;
  isCurrentWorkspaceLoad: (token: number) => boolean;
  resetGenerationState: () => void;
  setSource: Dispatch<SetStateAction<SourceInput | null>>;
  setView: Dispatch<SetStateAction<GameView>>;
  setGridSize: Dispatch<SetStateAction<GridSize>>;
  setActionInput: Dispatch<SetStateAction<string>>;
  setFps: Dispatch<SetStateAction<number>>;
  setExportScale: Dispatch<SetStateAction<ExportScale>>;
  setGenerationMode: Dispatch<SetStateAction<GenerationMode>>;
  setPipelineConfig: Dispatch<SetStateAction<PixelPipelineConfig>>;
  setBaseFrames: Dispatch<SetStateAction<SpriteFrameItem[]>>;
  setFrameHistory: Dispatch<SetStateAction<FrameHistoryState>>;
  setPixelStudioFocusId: Dispatch<SetStateAction<string | null>>;
  setRenderMode: Dispatch<SetStateAction<StageRenderMode>>;
  setStageTab: Dispatch<SetStateAction<StageWorkspaceTab>>;
  setLibraryOpen: Dispatch<SetStateAction<boolean>>;
  setErrorNotice: (message: string | null) => void;
}

export function useProjectLibrary({
  source,
  hasAnySprite,
  displayFrames,
  displayActionLabel,
  view,
  gridSize,
  fps,
  exportScale,
  generationMode,
  pipelineConfig,
  rawFramesRef,
  beginWorkspaceLoad,
  isCurrentWorkspaceLoad,
  resetGenerationState,
  setSource,
  setView,
  setGridSize,
  setActionInput,
  setFps,
  setExportScale,
  setGenerationMode,
  setPipelineConfig,
  setBaseFrames,
  setFrameHistory,
  setPixelStudioFocusId,
  setRenderMode,
  setStageTab,
  setLibraryOpen,
  setErrorNotice,
}: UseProjectLibraryArgs) {
  const [savedProjects, setSavedProjects] = useState<SavedSpriteProject[]>([]);
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);
  const [isSavingProject, setIsSavingProject] = useState(false);
  const [saveStatusLabel, setSaveStatusLabel] = useState<string | null>(null);

  const saveToastTimerRef = useRef<number | null>(null);
  // Ref guard (not state): two queued saves resolving in the same tick both
  // see a stale `isSavingProject=false` closure and would mint duplicate
  // projects (P1-3).
  const saveInFlightRef = useRef(false);

  useEffect(() => {
    let active = true;
    void getDefaultProjectLibrary()
      .listProjects()
      .then((list) => {
        if (active) setSavedProjects(list);
      })
      .catch(() => {
        // IndexedDB may be unavailable in restricted contexts; fail softly.
      });
    return () => {
      active = false;
      if (saveToastTimerRef.current !== null) {
        window.clearTimeout(saveToastTimerRef.current);
      }
    };
  }, []);

  const flashSaveStatus = useCallback((label: string) => {
    setSaveStatusLabel(label);
    if (saveToastTimerRef.current !== null) {
      window.clearTimeout(saveToastTimerRef.current);
    }
    saveToastTimerRef.current = window.setTimeout(() => {
      setSaveStatusLabel(null);
      saveToastTimerRef.current = null;
    }, 2200);
  }, []);

  const handleSaveProject = useCallback(
    async (overwriteId?: string) => {
      if (!source || !hasAnySprite || saveInFlightRef.current) return;
      saveInFlightRef.current = true;
      setIsSavingProject(true);
      setErrorNotice(null);
      try {
        const inferredGrid: GridSize =
          displayFrames[0]?.gridSize ??
          (displayFrames.length === 16
            ? 4
            : displayFrames.length === 9
              ? 3
              : gridSize);
        const record = serializeWorkspaceToProject({
          id: overwriteId,
          name: source.name,
          source,
          view,
          gridSize: inferredGrid,
          actionLabel: displayActionLabel,
          fps,
          exportScale,
          generationMode,
          pipelineConfig,
          frames: displayFrames,
        });
        const updatedList = await getDefaultProjectLibrary().saveProject(record);
        setSavedProjects(updatedList);
        setActiveProjectId(record.id);
        flashSaveStatus('Saved');
      } catch (err) {
        const detail =
          err instanceof Error
            ? err.message
            : 'Could not save project to browser library.';
        setErrorNotice(detail);
      } finally {
        saveInFlightRef.current = false;
        setIsSavingProject(false);
      }
    },
    [
      displayActionLabel,
      displayFrames,
      exportScale,
      flashSaveStatus,
      fps,
      generationMode,
      gridSize,
      hasAnySprite,
      pipelineConfig,
      setErrorNotice,
      source,
      view,
    ],
  );

  const handleLoadProject = useCallback(
    async (project: SavedSpriteProject) => {
      const loadToken = beginWorkspaceLoad();
      resetGenerationState();
      setErrorNotice(null);
      try {
        const hydrated = await hydrateProjectToWorkspace(project);
        if (!isCurrentWorkspaceLoad(loadToken)) return;
        rawFramesRef.current = hydrated.rawFrames;
        setSource(hydrated.source);
        setView(project.view);
        setGridSize(project.gridSize);
        setActionInput(project.actionLabel || DEFAULT_ACTION_LABEL);
        setFps(clampFps(project.fps));
        setExportScale(project.exportScale);
        setGenerationMode(project.generationMode);
        setPipelineConfig(project.pipelineConfig);
        setBaseFrames(hydrated.frames);
        setFrameHistory(EMPTY_FRAME_HISTORY);
        setActiveProjectId(project.id);
        setPixelStudioFocusId(null);
        setRenderMode('sprite');
        setStageTab('stage');
        setLibraryOpen(false);
      } catch (err) {
        if (!isCurrentWorkspaceLoad(loadToken)) return;
        const detail =
          err instanceof Error
            ? err.message
            : 'Could not load saved project from library.';
        setErrorNotice(detail);
      }
    },
    [
      beginWorkspaceLoad,
      isCurrentWorkspaceLoad,
      rawFramesRef,
      resetGenerationState,
      setActionInput,
      setBaseFrames,
      setErrorNotice,
      setExportScale,
      setFps,
      setFrameHistory,
      setGenerationMode,
      setGridSize,
      setLibraryOpen,
      setPipelineConfig,
      setPixelStudioFocusId,
      setRenderMode,
      setSource,
      setStageTab,
      setView,
    ],
  );

  const handleDeleteProject = useCallback(
    async (projectId: string) => {
      try {
        const updated =
          await getDefaultProjectLibrary().deleteProject(projectId);
        setSavedProjects(updated);
        setActiveProjectId((prev) => (prev === projectId ? null : prev));
      } catch {
        setErrorNotice('Could not delete project from local browser library.');
      }
    },
    [setErrorNotice],
  );

  return {
    savedProjects,
    activeProjectId,
    setActiveProjectId,
    isSavingProject,
    saveStatusLabel,
    handleSaveProject,
    handleLoadProject,
    handleDeleteProject,
  };
}
