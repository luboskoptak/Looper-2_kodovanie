// Main App - coordinates AudioEngine and UI

class LooperApp {
    constructor() {
        this.audioEngine = new AudioEngine();
        this.ui = new UI();
        this.animationFrameId = null;
        this.isInitialized = false;
        this.previousState = 'idle';
    }

    async init() {
        try {
            console.log('[App] Initializing...');
            this.ui.init();
            
            // Setup event listeners FIRST, before audio initialization
            // This ensures listeners are ready when buttons become enabled
            this.ui.setupEventListeners({
                getState: () => this.audioEngine.getState(),
                getLoopMode: () => this.audioEngine.getLoopMode(),
                onStartRecording: () => this.handleStartRecording(),
                onStopRecording: () => this.handleStopRecording(),
                onPlayLoop: () => this.handlePlayLoop(),
                onPauseLoop: () => this.handlePauseLoop(),
                onClearLoop: () => this.handleClearLoop(),
                onUndoLoop: () => this.handleUndoLoop(),
                onDownloadLoops: () => this.handleDownloadLoops(),
                onModeChange: (mode) => this.handleModeChange(mode)
            });
            
            // Initialize mode visualization
            this.ui.updateLoopMode(this.audioEngine.getLoopMode());
            
            // Set initial state (buttons will be disabled until audio is initialized)
            this.ui.updateState('idle', false, 0);
            this.ui.updateTime(0);
            
            // Request microphone access
            try {
                console.log('[App] Requesting microphone access...');
                await this.audioEngine.initAudio();
                this.isInitialized = true;
                console.log('[App] Audio initialized successfully');
                
                if (this.ui.elements.statusDisplay) {
                    this.ui.elements.statusDisplay.textContent = 'Pripravené';
                }
                
                // Enable record button explicitly - do this FIRST
                this.ui.enableRecordButton();
                
                // Update state with initialized flag
                this.ui.updateState('idle', true, 0);
                
                // Force enable record button multiple times to ensure it works
                if (this.ui.elements.recordButton) {
                    this.ui.elements.recordButton.disabled = false;
                    this.ui.elements.recordButton.removeAttribute('disabled');
                    this.ui.elements.recordButton.setAttribute('aria-disabled', 'false');
                    
                    // Test if button is actually clickable
                    const testClick = () => {
                        console.log('[App] Testing button clickability...');
                        const rect = this.ui.elements.recordButton.getBoundingClientRect();
                        console.log('[App] Button position:', rect);
                        console.log('[App] Button disabled:', this.ui.elements.recordButton.disabled);
                        console.log('[App] Button computed style:', {
                            pointerEvents: window.getComputedStyle(this.ui.elements.recordButton).pointerEvents,
                            cursor: window.getComputedStyle(this.ui.elements.recordButton).cursor,
                            opacity: window.getComputedStyle(this.ui.elements.recordButton).opacity
                        });
                    };
                    
                    // Test immediately and after a short delay
                    testClick();
                    setTimeout(testClick, 100);
                    setTimeout(testClick, 500);
                    
                    console.log('[App] Final check - Record button enabled:', !this.ui.elements.recordButton.disabled);
                }
            } catch (error) {
                console.error('[App] Failed to initialize audio:', error);
                
                // Check if it's a CORS/file:// protocol error
                if (window.location.protocol === 'file:' || error.message.includes('CORS') || error.message.includes('HTTP server')) {
                    const errorMsg = '⚠️ Aplikácia musí bežať cez HTTP server!\n\n' +
                                   'Spustite v termináli:\n' +
                                   '  cd looper-app\n' +
                                   '  node server.js\n\n' +
                                   'Potom otvorte: http://localhost:8000';
                    this.ui.showError(errorMsg);
                    alert(errorMsg);
                } else {
                    this.ui.showError('Prístup k mikrofónu je potrebný: ' + error.message);
                }
                
                // Keep buttons disabled if mic access fails
                this.ui.updateState('idle', false, 0);
            }
            
            this.startUpdateLoop();
            
            console.log('[App] Initialized successfully');
        } catch (error) {
            console.error('[App] Initialization failed:', error);
            this.ui.showError('Failed to initialize');
        }
    }

    async handleStartRecording() {
        console.log('[App] handleStartRecording called');
        try {
            // Check if audio is initialized
            if (!this.isInitialized) {
                console.log('[App] Audio not initialized, cannot record');
                this.ui.showError('Mikrofón nie je inicializovaný. Obnovte stránku.');
                return;
            }
            
            // Capture time IMMEDIATELY, before any async operations
            // This is critical for zero latency
            const audioContext = this.audioEngine.audioContext;
            const startTime = audioContext ? audioContext.currentTime : 0;
            
            // Ensure audio context is running for zero latency
            if (audioContext && audioContext.state === 'suspended') {
                await audioContext.resume();
            }
            
            console.log('[App] Starting recording at time:', startTime.toFixed(3) + 's');
            await this.audioEngine.startRecording();
            const newState = this.audioEngine.getState();
            const layerCount = this.audioEngine.getLayerCount();
            console.log('[App] Recording started, new state:', newState);
            this.ui.updateState(newState, this.isInitialized, layerCount);
        } catch (error) {
            console.error('[App] Failed to start recording:', error);
            this.ui.showError('Nahrávanie zlyhalo: ' + (error.message || error));
        }
    }
    
    handleStopRecording() {
        try {
            this.audioEngine.stopRecording();
        } catch (error) {
            console.error('[App] Failed to stop recording:', error);
            this.ui.showError('Stop recording failed');
        }
    }

    async handlePlayLoop() {
        try {
            await this.audioEngine.playLoop();
            const state = this.audioEngine.getState();
            const layerCount = this.audioEngine.getLayerCount();
            this.ui.updateState(state, this.isInitialized, layerCount);
        } catch (error) {
            console.error('[App] Failed to play loop:', error);
            this.ui.showError('Playback failed');
        }
    }

    handlePauseLoop() {
        try {
            this.audioEngine.pauseLoop();
            const state = this.audioEngine.getState();
            const layerCount = this.audioEngine.getLayerCount();
            this.ui.updateState(state, this.isInitialized, layerCount);
        } catch (error) {
            console.error('[App] Failed to pause loop:', error);
            this.ui.showError('Pause failed');
        }
    }

    handleClearLoop() {
        try {
            this.audioEngine.clearLoop();
            const state = this.audioEngine.getState();
            this.ui.updateState(state, this.isInitialized, 0);
            this.ui.updateTime(0);
        } catch (error) {
            console.error('[App] Failed to clear loop:', error);
            this.ui.showError('Clear failed');
            // Force update UI even on error
            const state = this.audioEngine.getState();
            this.ui.updateState(state, this.isInitialized, 0);
        }
    }
    
    handleUndoLoop() {
        try {
            const undone = this.audioEngine.undoLastLoop();
            if (undone) {
                const state = this.audioEngine.getState();
                const layerCount = this.audioEngine.getLayerCount();
                this.ui.updateState(state, this.isInitialized, layerCount);
                const loopDuration = this.audioEngine.getLoopDuration();
                this.ui.updateTime(loopDuration);
            }
        } catch (error) {
            console.error('[App] Failed to undo loop:', error);
            this.ui.showError('Undo failed');
        }
    }
    
    handleModeChange(mode) {
        try {
            this.audioEngine.setLoopMode(mode);
            this.ui.updateLoopMode(mode);
            console.log(`[App] Loop mode changed to: ${mode}`);
        } catch (error) {
            console.error('[App] Failed to change loop mode:', error);
            this.ui.showError('Zmena režimu zlyhala: ' + (error.message || error));
        }
    }
    
    async handleDownloadLoops() {
        // Show export modal
        if (this.ui.elements.exportModal) {
            this.showExportModal();
        } else {
            // Fallback to simple export
            await this.exportAllLayers();
        }
    }
    
    showExportModal() {
        const modal = this.ui.elements.exportModal;
        if (!modal) return;
        
        modal.style.display = 'block';
        
        // Update layer checkboxes
        const layerCount = this.audioEngine.getLayerCount();
        const checkboxesContainer = document.getElementById('layerCheckboxes');
        if (checkboxesContainer) {
            checkboxesContainer.innerHTML = '';
            for (let i = 0; i < layerCount; i++) {
                const layerInfo = this.audioEngine.getLayerInfo()[i];
                const label = document.createElement('label');
                label.className = 'layer-checkbox';
                label.innerHTML = `
                    <input type="checkbox" value="${i}" checked>
                    <span>Vrstva ${i + 1} (${layerInfo.duration.toFixed(2)}s)</span>
                `;
                checkboxesContainer.appendChild(label);
            }
        }
        
        // Setup event listeners
        const exportTypeRadios = document.querySelectorAll('input[name="exportType"]');
        const layerSelection = document.getElementById('layerSelection');
                exportTypeRadios.forEach(radio => {
                    radio.addEventListener('change', () => {
                        if (radio.value === 'individual') {
                            layerSelection.style.display = 'block';
                        } else {
                            layerSelection.style.display = 'none';
                        }
                    });
                });
        
        document.getElementById('selectAllLayers')?.addEventListener('click', () => {
            checkboxesContainer.querySelectorAll('input[type="checkbox"]').forEach(cb => cb.checked = true);
        });
        
        document.getElementById('deselectAllLayers')?.addEventListener('click', () => {
            checkboxesContainer.querySelectorAll('input[type="checkbox"]').forEach(cb => cb.checked = false);
        });
        
        document.getElementById('confirmExport')?.addEventListener('click', () => {
            this.performExport();
        });
        
        document.getElementById('cancelExport')?.addEventListener('click', () => {
            modal.style.display = 'none';
        });
        
        // Close on outside click
        modal.addEventListener('click', (e) => {
            if (e.target === modal) {
                modal.style.display = 'none';
            }
        });
    }
    
    async performExport() {
        try {
            const exportType = document.querySelector('input[name="exportType"]:checked')?.value;
            const modal = this.ui.elements.exportModal;
            
            if (exportType === 'mixed') {
                // Export all layers mixed
                await this.exportAllLayers();
            } else if (exportType === 'individual') {
                // Export individual layers
                const checkboxes = document.querySelectorAll('#layerCheckboxes input[type="checkbox"]:checked');
                if (checkboxes.length === 0) {
                    this.ui.showError('Vyberte aspoň jednu vrstvu');
                    return;
                }
                
                const selectedLayers = Array.from(checkboxes).map(cb => parseInt(cb.value));
                
                // Export each layer separately
                for (const layerIndex of selectedLayers) {
                    await this.exportSingleLayer(layerIndex);
                    // Small delay between downloads
                    await new Promise(resolve => setTimeout(resolve, 100));
                }
            }
            
            modal.style.display = 'none';
        } catch (error) {
            console.error('[App] Export failed:', error);
            this.ui.showError('Export zlyhal: ' + (error.message || error));
        }
    }
    
    async exportAllLayers() {
        try {
            this.ui.showError('Exportujem...');
            const audioBuffer = await this.audioEngine.exportLoops();
            const wavBlob = await this.audioEngine.audioBufferToWav(audioBuffer);
            this.downloadBlob(wavBlob, `looper-mixed-${new Date().getTime()}.wav`);
            this.ui.showError('Export dokončený');
        } catch (error) {
            throw error;
        }
    }
    
    async exportSingleLayer(layerIndex) {
        try {
            const audioBuffer = await this.audioEngine.exportLayer(layerIndex);
            const wavBlob = await this.audioEngine.audioBufferToWav(audioBuffer);
            this.downloadBlob(wavBlob, `looper-layer-${layerIndex + 1}-${new Date().getTime()}.wav`);
        } catch (error) {
            throw error;
        }
    }
    
    downloadBlob(blob, filename) {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
    }

    startUpdateLoop() {
        const update = () => {
            const state = this.audioEngine.getState();
            
            if (state !== this.previousState) {
                const layerCount = this.audioEngine.getLayerCount();
                this.ui.updateState(state, this.isInitialized, layerCount);
                this.previousState = state;
            }
            
            // Update visualization - always update, even if state hasn't changed
            if (this.ui.visualizer) {
                try {
                    if (state === 'playing') {
                        const progress = this.audioEngine.getPlaybackProgress();
                        // Always show something, even if progress is empty
                        if (progress.length === 0) {
                            const layerInfo = this.audioEngine.getLayerInfo();
                            this.ui.visualizer.update(layerInfo);
                        } else {
                            this.ui.visualizer.update(progress);
                        }
                    } else if (state === 'hasLoop') {
                        const staticProgress = this.audioEngine.getLayerInfo();
                        this.ui.visualizer.update(staticProgress);
                    } else if (state === 'recording') {
                        // During recording, show existing loops with progress if they're playing
                        const existingProgress = this.audioEngine.getPlaybackProgress();
                        
                        // If no progress (not playing), show static info
                        let displayProgress = existingProgress.length > 0 
                            ? existingProgress 
                            : this.audioEngine.getLayerInfo();
                        
                        // Calculate recording time for visual progress
                        const recordingTime = this.audioEngine.getRecordingTime();
                        const estimatedDuration = Math.max(1, recordingTime + 0.5); // Estimate at least 1 second
                        
                        // Add recording layer with animated progress
                        const recordingProgress = {
                            layer: displayProgress.length,
                            duration: estimatedDuration,
                            progress: Math.min(0.99, recordingTime / estimatedDuration), // Animate progress
                            elapsed: recordingTime,
                            isRecording: true
                        };
                        this.ui.visualizer.update([...displayProgress, recordingProgress]);
                    } else {
                        // Idle state - show empty
                        this.ui.visualizer.update([]);
                    }
                } catch (error) {
                    console.error('[App] Error updating visualization:', error);
                    // Fallback - show layer info
                    try {
                        const layerInfo = this.audioEngine.getLayerInfo();
                        this.ui.visualizer.update(layerInfo);
                    } catch (e) {
                        console.error('[App] Failed to show fallback visualization:', e);
                    }
                }
            }
            
            if (state === 'recording') {
                const recordingTime = this.audioEngine.getRecordingTime();
                this.ui.updateTime(recordingTime);
            } else if (state === 'playing' || state === 'hasLoop') {
                const loopDuration = this.audioEngine.getLoopDuration();
                this.ui.updateTime(loopDuration);
            }
            
            this.animationFrameId = requestAnimationFrame(update);
        };
        
        update();
    }

    cleanup() {
        if (this.animationFrameId) {
            cancelAnimationFrame(this.animationFrameId);
        }
        this.audioEngine.cleanup();
    }
}

