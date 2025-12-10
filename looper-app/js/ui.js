// UI Module - handles all UI interactions and visualization

// Loop Visualizer
class LoopVisualizer {
    constructor(canvasElement) {
        this.canvas = canvasElement;
        this.ctx = canvasElement.getContext('2d');
        this.colors = [
            '#ff4444', // Red
            '#44ff44', // Green
            '#4488ff', // Blue
            '#ff8844', // Orange
            '#ff44ff', // Magenta
            '#44ffff', // Cyan
            '#ffff44', // Yellow
            '#8844ff'  // Purple
        ];
        
        this.resize();
        window.addEventListener('resize', () => this.resize());
    }
    
    resize() {
        const container = this.canvas.parentElement;
        const size = Math.min(container.clientWidth, container.clientHeight, 350);
        this.canvas.width = size;
        this.canvas.height = size;
        this.canvas.style.width = size + 'px';
        this.canvas.style.height = size + 'px';
    }
    
    draw(progressData) {
        const ctx = this.ctx;
        const centerX = this.canvas.width / 2;
        const centerY = this.canvas.height / 2;
        const maxRadius = Math.min(centerX, centerY) - 10;
        
        // Clear canvas
        ctx.fillStyle = 'rgba(26, 26, 26, 0.8)';
        ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
        
        if (!progressData || progressData.length === 0) {
            // Draw empty circle
            ctx.strokeStyle = 'rgba(255, 255, 255, 0.15)';
            ctx.lineWidth = 3;
            ctx.beginPath();
            ctx.arc(centerX, centerY, maxRadius, 0, Math.PI * 2);
            ctx.stroke();
            return;
        }
        
        const layerThickness = 6;
        const spacing = 4;
        const startRadius = 20;
        
        // First loop (index 0) is innermost, newest is outermost
        progressData.forEach((layer, index) => {
            const layerRadius = startRadius + (index * (layerThickness + spacing));
            
            if (layerRadius + layerThickness / 2 > maxRadius) {
                return;
            }
            
            const isRecording = layer.isRecording || false;
            // Use gray during recording, then the assigned color for the layer
            const layerColor = this.colors[layer.layer % this.colors.length];
            const color = isRecording ? '#808080' : layerColor;
            
            if (isRecording) {
                // Recording circle - GRAY and animated
                // Background circle
                ctx.strokeStyle = 'rgba(128, 128, 128, 0.2)';
                ctx.lineWidth = layerThickness;
                ctx.lineCap = 'round';
                ctx.beginPath();
                ctx.arc(centerX, centerY, layerRadius, 0, Math.PI * 2);
                ctx.stroke();
                
                // Animated progress arc (gray pulsing)
                const currentTime = Date.now() / 1000;
                const pulseProgress = (currentTime % 2) / 2; // 2 second pulse cycle
                const startAngle = 0;
                const endAngle = startAngle + (Math.PI * 2 * Math.min(0.95, layer.progress || pulseProgress));
                
                const grayGradient = ctx.createLinearGradient(
                    centerX - layerRadius, centerY - layerRadius,
                    centerX + layerRadius, centerY + layerRadius
                );
                grayGradient.addColorStop(0, '#808080');
                grayGradient.addColorStop(1, '#aaaaaa');
                
                ctx.strokeStyle = grayGradient;
                ctx.lineWidth = layerThickness;
                ctx.lineCap = 'round';
                ctx.beginPath();
                ctx.arc(centerX, centerY, layerRadius, startAngle, endAngle);
                ctx.stroke();
                
                // Pulsing dot
                const dotX = centerX + Math.cos(endAngle) * layerRadius;
                const dotY = centerY + Math.sin(endAngle) * layerRadius;
                const pulseSize = layerThickness * (0.8 + 0.4 * Math.sin(currentTime * 5));
                
                const glowGradient = ctx.createRadialGradient(dotX, dotY, 0, dotX, dotY, pulseSize);
                glowGradient.addColorStop(0, '#808080');
                glowGradient.addColorStop(0.5, '#aaaaaa');
                glowGradient.addColorStop(1, 'transparent');
                ctx.fillStyle = glowGradient;
                ctx.beginPath();
                ctx.arc(dotX, dotY, pulseSize, 0, Math.PI * 2);
                ctx.fill();
                
                ctx.fillStyle = '#808080';
                ctx.beginPath();
                ctx.arc(dotX, dotY, layerThickness * 0.5, 0, Math.PI * 2);
                ctx.fill();
            } else {
                // Background circle
                ctx.strokeStyle = 'rgba(255, 255, 255, 0.15)';
                ctx.lineWidth = layerThickness;
                ctx.lineCap = 'round';
                ctx.beginPath();
                ctx.arc(centerX, centerY, layerRadius, 0, Math.PI * 2);
                ctx.stroke();
                
                // Progress arc
                const startAngle = 0;
                const endAngle = startAngle + (Math.PI * 2 * layer.progress);
                
                const gradient = ctx.createLinearGradient(
                    centerX - layerRadius, centerY - layerRadius,
                    centerX + layerRadius, centerY + layerRadius
                );
                gradient.addColorStop(0, color);
                gradient.addColorStop(1, this._lightenColor(color, 20));
                
                ctx.strokeStyle = gradient;
                ctx.lineWidth = layerThickness;
                ctx.lineCap = 'round';
                ctx.beginPath();
                ctx.arc(centerX, centerY, layerRadius, startAngle, endAngle);
                ctx.stroke();
                
                // Progress dot
                const dotX = centerX + Math.cos(endAngle) * layerRadius;
                const dotY = centerY + Math.sin(endAngle) * layerRadius;
                
                const glowGradient = ctx.createRadialGradient(dotX, dotY, 0, dotX, dotY, layerThickness);
                glowGradient.addColorStop(0, color);
                glowGradient.addColorStop(0.5, this._lightenColor(color, 30));
                glowGradient.addColorStop(1, 'transparent');
                ctx.fillStyle = glowGradient;
                ctx.beginPath();
                ctx.arc(dotX, dotY, layerThickness * 0.8, 0, Math.PI * 2);
                ctx.fill();
                
                ctx.fillStyle = color;
                ctx.beginPath();
                ctx.arc(dotX, dotY, layerThickness * 0.5, 0, Math.PI * 2);
                ctx.fill();
            }
        });
    }
    
    _lightenColor(color, percent) {
        const num = parseInt(color.replace("#", ""), 16);
        const r = Math.min(255, (num >> 16) + percent);
        const g = Math.min(255, ((num >> 8) & 0x00FF) + percent);
        const b = Math.min(255, (num & 0x0000FF) + percent);
        return `#${((r << 16) | (g << 8) | b).toString(16).padStart(6, '0')}`;
    }
    
    update(progressData) {
        this.draw(progressData);
    }
}

// UI Class
class UI {
    constructor() {
        this.elements = {
            recordButton: null,
            playPauseButton: null,
            clearButton: null,
            undoButton: null,
            downloadLink: null,
            exportButton: null,
            exportModal: null,
            statusDisplay: null,
            timeDisplay: null,
            visualizationCanvas: null
        };
        this.visualizer = null;
        this.eventListenersSetup = false; // Track if listeners are already set up
    }

    init() {
        console.log('[UI] Initializing UI elements...');
        this.elements.recordButton = document.getElementById('recordButton');
        this.elements.playPauseButton = document.getElementById('playPauseButton');
        this.elements.clearButton = document.getElementById('clearButton');
        this.elements.undoButton = document.getElementById('undoButton');
        this.elements.downloadLink = document.getElementById('downloadLink');
        this.elements.exportButton = document.getElementById('exportButton');
        this.elements.exportModal = document.getElementById('exportModal');
        this.elements.statusDisplay = document.getElementById('statusDisplay');
        this.elements.timeDisplay = document.getElementById('timeDisplay');
        this.elements.visualizationCanvas = document.getElementById('loopVisualization');
        
        // Disable record button initially until audio is initialized
        if (this.elements.recordButton) {
            this.elements.recordButton.disabled = true;
            console.log('[UI] Record button disabled until initialization');
        }
        
        if (this.elements.visualizationCanvas) {
            this.visualizer = new LoopVisualizer(this.elements.visualizationCanvas);
            console.log('[UI] Visualizer initialized');
        }
        
        console.log('[UI] Elements initialized');
    }

    updateState(state, isInitialized = true, layerCount = 0) {
        console.log(`[UI] State update: ${state}, initialized: ${isInitialized}, layers: ${layerCount}`);
        
        const statusText = {
            'idle': '',
            'recording': 'Recording...',
            'hasLoop': '',
            'playing': ''
        };
        if (this.elements.statusDisplay) {
            this.elements.statusDisplay.textContent = statusText[state] || '';
        }
        
        if (this.elements.recordButton) {
            if (state === 'recording') {
                this.elements.recordButton.textContent = 'STOP';
                this.elements.recordButton.classList.add('recording');
                // Add visual indicator class for recording animation
                this.elements.recordButton.classList.add('is-recording');
            } else {
                this.elements.recordButton.textContent = 'REC';
                this.elements.recordButton.classList.remove('recording');
                this.elements.recordButton.classList.remove('is-recording');
            }
            // Record button is enabled if initialized (unless we explicitly want it disabled)
            // Always enable if initialized, regardless of state
            if (isInitialized) {
                this.elements.recordButton.disabled = false;
                this.elements.recordButton.removeAttribute('disabled');
            }
            console.log(`[UI] Record button - disabled: ${this.elements.recordButton.disabled}, state: ${state}, initialized: ${isInitialized}`);
        }
        
        if (this.elements.playPauseButton) {
            if (state === 'playing') {
                this.elements.playPauseButton.textContent = '⏸';
                this.elements.playPauseButton.classList.add('playing');
            } else {
                this.elements.playPauseButton.textContent = '▶';
                this.elements.playPauseButton.classList.remove('playing');
            }
            this.elements.playPauseButton.disabled = (state === 'idle' || state === 'recording');
        }
        
        if (this.elements.clearButton) {
            // Clear button: disable only during active recording when no loops exist
            // Otherwise always enable (allows clearing even in error states)
            const hasLoops = layerCount > 0;
            if (state === 'recording' && !hasLoops) {
                // Only disable if recording and no loops yet
                this.elements.clearButton.disabled = true;
            } else {
                // Enable in all other cases (allows recovery from bad states)
                this.elements.clearButton.disabled = false;
            }
        }
        
        const hasLoops = state === 'hasLoop' || state === 'playing';
        if (this.elements.undoButton) {
            this.elements.undoButton.disabled = !hasLoops || state === 'recording';
        }
        
        if (this.elements.exportButton) {
            this.elements.exportButton.disabled = !hasLoops || state === 'recording';
        }
    }
    
    enableRecordButton() {
        if (!this.elements.recordButton) {
            console.error('[UI] Record button element not found!');
            return;
        }
        
        // Multiple ways to enable the button
        this.elements.recordButton.disabled = false;
        this.elements.recordButton.removeAttribute('disabled');
        this.elements.recordButton.setAttribute('aria-disabled', 'false');
        
        // Force CSS properties
        this.elements.recordButton.style.pointerEvents = 'auto';
        this.elements.recordButton.style.cursor = 'pointer';
        this.elements.recordButton.style.opacity = '1';
        this.elements.recordButton.style.userSelect = 'auto';
        
        // Remove any classes that might disable it
        this.elements.recordButton.classList.remove('disabled');
        
        console.log('[UI] Record button explicitly enabled');
        console.log('[UI] Record button state:', {
            disabled: this.elements.recordButton.disabled,
            hasDisabledAttr: this.elements.recordButton.hasAttribute('disabled'),
            ariaDisabled: this.elements.recordButton.getAttribute('aria-disabled'),
            pointerEvents: this.elements.recordButton.style.pointerEvents,
            computedPointerEvents: window.getComputedStyle(this.elements.recordButton).pointerEvents,
            computedCursor: window.getComputedStyle(this.elements.recordButton).cursor,
            computedOpacity: window.getComputedStyle(this.elements.recordButton).opacity
        });
        
        // Verify event listener is attached
        const hasListener = this.elements.recordButton.onclick !== null || 
                           this.elements.recordButton.getEventListeners ? 
                           this.elements.recordButton.getEventListeners('click')?.length > 0 : 
                           'unknown';
        console.log('[UI] Record button has click listener:', hasListener);
    }

    updateTime(seconds) {
        const minutes = Math.floor(seconds / 60);
        const secs = Math.floor(seconds % 60);
        const display = `${minutes.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
        this.elements.timeDisplay.textContent = display;
    }

    setupEventListeners(callbacks) {
        if (!this.elements.recordButton || !this.elements.playPauseButton || !this.elements.clearButton) {
            console.error('[UI] Cannot setup event listeners - elements not initialized');
            console.error('[UI] recordButton:', this.elements.recordButton);
            console.error('[UI] playPauseButton:', this.elements.playPauseButton);
            console.error('[UI] clearButton:', this.elements.clearButton);
            return;
        }
        
        // Prevent duplicate setup
        if (this.eventListenersSetup) {
            console.warn('[UI] Event listeners already set up, skipping');
            return;
        }
        
        console.log('[UI] Setting up event listeners...');
        
        // Debounce timer for record button to prevent double clicks
        // REDUCED from 300ms to 50ms for lower latency
        let recordButtonLastClick = 0;
        const RECORD_BUTTON_DEBOUNCE_MS = 50; // 50ms debounce (was 300ms)
        
        // Store original onclick handler if exists, then remove it
        this.elements.recordButton.onclick = null;
        
        // Add click handler with debouncing
        const recordButtonHandler = (e) => {
            e.preventDefault();
            e.stopPropagation();
            e.stopImmediatePropagation(); // Prevent other listeners
            
            const now = Date.now();
            const timeSinceLastClick = now - recordButtonLastClick;
            
            if (timeSinceLastClick < RECORD_BUTTON_DEBOUNCE_MS) {
                console.log('[UI] REC button click ignored (debounce):', timeSinceLastClick + 'ms since last click');
                return;
            }
            
            recordButtonLastClick = now;
            
            console.log('[UI] REC button clicked!', {
                disabled: this.elements.recordButton.disabled,
                state: callbacks.getState()
            });
            
            if (this.elements.recordButton.disabled) {
                console.warn('[UI] REC button is disabled, ignoring click');
                return;
            }
            
            const state = callbacks.getState();
            console.log('[UI] Current state:', state);
            
            if (state === 'recording') {
                callbacks.onStopRecording();
            } else {
                callbacks.onStartRecording();
            }
        };
        
        // Remove any existing listeners first by cloning the button
        const newRecordButton = this.elements.recordButton.cloneNode(true);
        this.elements.recordButton.parentNode.replaceChild(newRecordButton, this.elements.recordButton);
        this.elements.recordButton = newRecordButton;
        
        // Add click listener only - no mousedown/touchstart to prevent holding behavior
        this.elements.recordButton.addEventListener('click', recordButtonHandler, { passive: false, once: false });
        
        // Mark as setup
        this.eventListenersSetup = true;
        
        console.log('[UI] Record button after setup:', {
            disabled: this.elements.recordButton.disabled,
            hasListener: true
        });
        
        this.elements.playPauseButton.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            console.log('[UI] Play/Pause button clicked');
            const state = callbacks.getState();
            if (state === 'playing') {
                callbacks.onPauseLoop();
            } else {
                callbacks.onPlayLoop();
            }
        });
        
        this.elements.clearButton.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            console.log('[UI] Clear button clicked');
            callbacks.onClearLoop();
        });
        
        if (this.elements.undoButton) {
            this.elements.undoButton.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                console.log('[UI] Undo button clicked');
                callbacks.onUndoLoop();
            });
        }
        
        if (this.elements.exportButton) {
            this.elements.exportButton.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                console.log('[UI] Export button clicked');
                callbacks.onDownloadLoops();
            });
        }
        
        // Mode selector buttons
        const modeBoxed = document.getElementById('modeBoxed');
        const modeInfinity = document.getElementById('modeInfinity');
        
        if (modeBoxed) {
            modeBoxed.addEventListener('click', () => {
                console.log('[UI] Boxed mode selected');
                if (callbacks.onModeChange) {
                    callbacks.onModeChange('boxed');
                }
            });
        }
        
        if (modeInfinity) {
            modeInfinity.addEventListener('click', () => {
                console.log('[UI] Infinity mode selected');
                if (callbacks.onModeChange) {
                    callbacks.onModeChange('infinity');
                }
            });
        }
        
        console.log('[UI] Event listeners set up');
    }
    
    updateLoopMode(mode) {
        const vizContainer = document.getElementById('visualizationContainer');
        const modeBoxed = document.getElementById('modeBoxed');
        const modeInfinity = document.getElementById('modeInfinity');
        
        if (vizContainer) {
            // Remove all mode classes
            vizContainer.classList.remove('mode-infinity', 'mode-boxed');
            // Add current mode class
            vizContainer.classList.add(`mode-${mode}`);
        }
        
        // Update button states
        if (modeBoxed) {
            modeBoxed.classList.remove('active');
            if (mode === 'boxed') {
                modeBoxed.classList.add('active', 'mode-boxed');
            }
        }
        
        if (modeInfinity) {
            modeInfinity.classList.remove('active');
            if (mode === 'infinity') {
                modeInfinity.classList.add('active', 'mode-infinity');
            }
        }
    }

    showError(message) {
        this.elements.statusDisplay.textContent = `Error: ${message}`;
        this.elements.statusDisplay.style.color = 'var(--primary-color)';
        
        setTimeout(() => {
            this.elements.statusDisplay.style.color = '';
        }, 3000);
    }
    
    openExportModal(layerInfo) {
        const modal = this.elements.exportModal;
        if (!modal) return;
        
        modal.style.display = 'block';
        
        // Update layer checkboxes
        const layerCount = layerInfo.length;
        const checkboxesContainer = document.getElementById('layerCheckboxes');
        if (checkboxesContainer) {
            checkboxesContainer.innerHTML = '';
            for (let i = 0; i < layerCount; i++) {
                const info = layerInfo[i];
                const label = document.createElement('label');
                label.className = 'layer-checkbox';
                label.innerHTML = `
                    <input type="checkbox" value="${i}" checked>
                    <span>Vrstva ${i + 1} (${info.duration.toFixed(2)}s)</span>
                `;
                checkboxesContainer.appendChild(label);
            }
        }
    }
    
    closeExportModal() {
        const modal = this.elements.exportModal;
        if (modal) {
            modal.style.display = 'none';
        }
    }
}


