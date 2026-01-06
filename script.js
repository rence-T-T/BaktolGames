// ===== SUPABASE CONFIGURATION =====
// Replace these with your actual Supabase credentials
const SUPABASE_URL = 'https://ssjtjqeswoqutsdwzxcu.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_jW0_CWDl4cL9-04A0nkJKw_ExwtUCUh';

import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js/+esm'

const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY)


// ===== GLOBAL STATE =====
let currentUser = {
    id: null,
    username: '',
    roomId: null,
    isCreator: false,
    currency: 500,
    cards: [],
    isReady: false,
    isSpectator: false
};

let currentRoom = {
    id: null,
    code: '',
    mode: 'traditional',
    state: 'lobby', // lobby, playing, ended
    pot: 0,
    drawnNumbers: [],
    creatorId: null,
    numberSequence: [],
    current_draw_index: -1
};

let allPlayers = [];
let drawingInterval = null;
let realtimeChannel = null;

// ===== UTILITY FUNCTIONS =====
function generateRoomCode() {
    return Math.random().toString(36).substring(2, 8).toUpperCase();
}

function generateUserId() {
    return 'user_' + Date.now() + '_' + Math.random().toString(36).substring(2, 9);
}

function getNumberRangeForColumn(col) {
    const ranges = { 0: [1, 15], 1: [16, 30], 2: [31, 45], 3: [46, 60], 4: [61, 75] };
    return ranges[col];
}

function generateRandomCard() {
    const card = [];
    for (let col = 0; col < 5; col++) {
        const [min, max] = getNumberRangeForColumn(col);
        const used = new Set();
        const column = [];
        
        for (let row = 0; row < 5; row++) {
            if (col === 2 && row === 2) {
                column.push(0); // Free space
            } else {
                let num;
                do {
                    num = Math.floor(Math.random() * (max - min + 1)) + min;
                } while (used.has(num));
                used.add(num);
                column.push(num);
            }
        }
        card.push(column);
    }
    return card;
}

function shuffleArray(array) {
    const shuffled = [...array];
    for (let i = shuffled.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    return shuffled;
}

function showScreen(screenId) {
    document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
    document.getElementById(screenId).classList.add('active');
}

// ===== SCREEN NAVIGATION =====
document.getElementById('create-room-btn').addEventListener('click', createRoom);
document.getElementById('join-room-btn').addEventListener('click', joinRoom);
document.getElementById('leave-room-btn').addEventListener('click', leaveRoom);

async function createRoom() {
    const username = document.getElementById('create-username').value.trim();
    const mode = document.getElementById('game-mode').value;
    
    if (!username) {
        alert('Please enter a username');
        return;
    }
    
    currentUser.username = username;
    currentUser.id = generateUserId();
    currentUser.isCreator = true;
    currentUser.currency = 500;
    
    const roomCode = generateRoomCode();
    
    const { data, error } = await supabase
        .from('rooms')
        .insert({
            code: roomCode,
            mode: mode,
            state: 'lobby',
            creator_id: currentUser.id,
            pot: 0,
            drawn_numbers: []
        })
        .select()
        .single();
    
    if (error) {
        console.error('Error creating room:', error);
        alert('Failed to create room');
        return;
    }
    
    currentRoom.id = data.id;
    currentRoom.code = roomCode;
    currentRoom.mode = mode;
    currentRoom.creatorId = currentUser.id;
    currentUser.roomId = data.id;
    
    await addPlayerToRoom();
    setupRealtimeSubscription();
    showLobbyScreen();
}

async function joinRoom() {
    const username = document.getElementById('join-username').value.trim();
    const roomCode = document.getElementById('room-code-input').value.trim().toUpperCase();
    
    if (!username || !roomCode) {
        alert('Please enter username and room code');
        return;
    }
    
    const { data, error } = await supabase
        .from('rooms')
        .select('*')
        .eq('code', roomCode)
        .single();
    
    if (error || !data) {
        alert('Room not found');
        return;
    }
    
    currentUser.username = username;
    currentUser.id = generateUserId();
    currentUser.roomId = data.id;
    currentRoom.id = data.id;
    currentRoom.code = data.code;
    currentRoom.mode = data.mode;
    currentRoom.state = data.state;
    currentRoom.creatorId = data.creator_id;
    
    // Check if joining mid-game
    if (data.state === 'playing') {
        currentUser.isSpectator = true;
    }
    
    // Check if rejoining with same username
    const { data: existingPlayer } = await supabase
        .from('players')
        .select('*')
        .eq('room_id', data.id)
        .eq('username', username)
        .single();
    
    if (existingPlayer) {
        currentUser.id = existingPlayer.id;
        currentUser.currency = existingPlayer.currency;
        currentUser.cards = existingPlayer.cards || [];
        currentUser.isReady = existingPlayer.is_ready;
    } else {
        currentUser.currency = 500;
    }
    
    await addPlayerToRoom();
    setupRealtimeSubscription();
    
    if (data.state === 'playing') {
        showGameScreen();
    } else {
        showLobbyScreen();
    }
}

async function addPlayerToRoom() {
    const { error } = await supabase
        .from('players')
        .upsert({
            id: currentUser.id,
            room_id: currentUser.roomId,
            username: currentUser.username,
            currency: currentUser.currency,
            cards: currentUser.cards,
            is_ready: currentUser.isReady,
            is_spectator: currentUser.isSpectator,
            connected: true
        });
    
    if (error) console.error('Error adding player:', error);
}

async function leaveRoom() {
    await supabase
        .from('players')
        .update({ connected: false })
        .eq('id', currentUser.id);
    
    if (realtimeChannel) {
        await supabase.removeChannel(realtimeChannel);
    }
    
    resetUserState();
    showScreen('landing-screen');
}

function resetUserState() {
    currentUser = {
        id: null,
        username: '',
        roomId: null,
        isCreator: false,
        currency: 500,
        cards: [],
        isReady: false,
        isSpectator: false
    };
    currentRoom = {
        id: null,
        code: '',
        mode: 'traditional',
        state: 'lobby',
        pot: 0,
        drawnNumbers: [],
        creatorId: null,
        numberSequence: [],
        current_draw_index: -1
    };
    allPlayers = [];
}

// ===== REALTIME SUBSCRIPTION =====
function setupRealtimeSubscription() {
    realtimeChannel = supabase.channel(`room:${currentRoom.id}`)
        .on('postgres_changes', {
            event: '*',
            schema: 'public',
            table: 'players',
            filter: `room_id=eq.${currentRoom.id}`
        }, handlePlayerChange)
        .on('postgres_changes', {
            event: '*',
            schema: 'public',
            table: 'rooms',
            filter: `id=eq.${currentRoom.id}`
        }, handleRoomChange)
        .subscribe();
    
    loadPlayers();
    loadRoomData();
}

async function handlePlayerChange(payload) {
    await loadPlayers();
}

async function handleRoomChange(payload) {
    await loadRoomData();
}

async function loadPlayers() {
    const { data, error } = await supabase
        .from('players')
        .select('*')
        .eq('room_id', currentRoom.id)
        .eq('connected', true);
    
    if (!error && data) {
        allPlayers = data;
        updatePlayersDisplay();
    }
}

async function loadRoomData() {
    const { data, error } = await supabase
        .from('rooms')
        .select('*')
        .eq('id', currentRoom.id)
        .single();
    
    if (!error && data) {
        const previousState = currentRoom.state;
        const previousDrawIndex = currentRoom.current_draw_index;
        
        currentRoom.state = data.state;
        currentRoom.pot = data.pot;
        currentRoom.drawnNumbers = data.drawn_numbers || [];
        currentRoom.mode = data.mode;
        currentRoom.numberSequence = data.number_sequence || [];
        currentRoom.current_draw_index = data.current_draw_index;
        
        // Auto-transition to game screen when game starts
        if (previousState === 'lobby' && data.state === 'playing') {
            showGameScreen();
            startNumberDrawing();
        }
        
        // If the draw index changed, animate the new number and update drawn numbers
        if (currentRoom.state === 'playing' && 
            data.current_draw_index !== undefined && 
            data.current_draw_index !== previousDrawIndex &&
            data.current_draw_index >= 0) {
            
            const newNumber = currentRoom.numberSequence[data.current_draw_index];
            
            // Update drawn numbers list
            if (!currentRoom.drawnNumbers.includes(newNumber)) {
                currentRoom.drawnNumbers.push(newNumber);
            }
            
            animateNumberDraw(newNumber);
            updateRecentNumbers();
        }
        
        if (currentRoom.state === 'playing') {
            updateGameDisplay();
        }
    }
}

function updateGameDisplay() {
    if (currentRoom.state === 'playing') {
        updateRecentNumbers();
        displayPlayerCards();
        displayOtherPlayers();
    }
}


// ===== LOBBY SCREEN =====
function showLobbyScreen() {
    showScreen('lobby-screen');
    document.getElementById('room-code-display').textContent = currentRoom.code;
    document.getElementById('mode-display').textContent = currentRoom.mode === 'traditional' ? 'Traditional' : 'Blackout';
    document.getElementById('lobby-currency-display').textContent = currentUser.currency;
    
    if (currentUser.isCreator) {
        document.getElementById('creator-controls').style.display = 'block';
    }
    
    updateCardsDisplay();
    updatePlayersDisplay();
}

function updatePlayersDisplay() {
    const playersList = document.getElementById('players-list');
    const spectatorsList = document.getElementById('spectators-list');
    
    playersList.innerHTML = '<h4>Active Players</h4>';
    spectatorsList.innerHTML = '<h4>Spectators</h4>';
    
    allPlayers.forEach(player => {
        const playerDiv = document.createElement('div');
        playerDiv.className = 'player-item';
        
        const readyStatus = player.is_ready ? '✓' : '○';
        const cardCount = (player.cards || []).length;
        
        playerDiv.innerHTML = `
            <span>${readyStatus} ${player.username} (${cardCount} cards)</span>
            ${currentUser.isCreator && player.id !== currentUser.id ? 
                `<button onclick="kickPlayer('${player.id}')">Kick</button>` : ''}
        `;
        
        if (player.is_spectator) {
            spectatorsList.appendChild(playerDiv);
        } else {
            playersList.appendChild(playerDiv);
        }
    });
}

async function kickPlayer(playerId) {
    await supabase
        .from('players')
        .update({ connected: false })
        .eq('id', playerId);
}

window.kickPlayer = kickPlayer;


// ===== CARD MANAGEMENT =====
document.getElementById('buy-card-btn').addEventListener('click', buyCard);
document.getElementById('ready-btn').addEventListener('click', setReady);
document.getElementById('unready-btn').addEventListener('click', setUnready);
document.getElementById('force-start-btn').addEventListener('click', forceStartGame);

async function buyCard() {
    if (currentUser.currency < 50) {
        alert('Not enough currency');
        return;
    }
    
    currentUser.currency -= 50;
    const newCard = {
        id: 'card_' + Date.now(),
        numbers: generateRandomCard(),
        marks: Array(5).fill(null).map(() => Array(5).fill(false))
    };
    newCard.marks[2][2] = true; // Free space
    
    currentUser.cards.push(newCard);
    
    await updatePlayerInDB();
    await updateRoomPot(50);
    
    updateCardsDisplay();
    document.getElementById('lobby-currency-display').textContent = currentUser.currency;
}

async function updatePlayerInDB() {
    await supabase
        .from('players')
        .update({
            currency: currentUser.currency,
            cards: currentUser.cards,
            is_ready: currentUser.isReady
        })
        .eq('id', currentUser.id);
}

async function updateRoomPot(amount) {
    currentRoom.pot += amount;
    await supabase
        .from('rooms')
        .update({ pot: currentRoom.pot })
        .eq('id', currentRoom.id);
}

function updateCardsDisplay() {
    document.getElementById('card-count').textContent = currentUser.cards.length;
    const container = document.getElementById('cards-container');
    container.innerHTML = '';
    
    currentUser.cards.forEach((card, index) => {
        const cardPreview = document.createElement('div');
        cardPreview.className = 'card-preview';
        cardPreview.innerHTML = `
            <div>Card ${index + 1}</div>
            <button onclick="editCard(${index})">Edit</button>
        `;
        container.appendChild(cardPreview);
    });
}

let currentEditingCardIndex = null;

function editCard(index) {
    currentEditingCardIndex = index;
    const card = currentUser.cards[index];
    
    showCardEditor(card);
}

window.editCard = editCard;


function showCardEditor(card) {
    document.getElementById('card-editor-modal').style.display = 'flex';
    
    const grid = document.getElementById('editor-grid');
    grid.innerHTML = '';
    
    for (let row = 0; row < 5; row++) {
        for (let col = 0; col < 5; col++) {
            const cell = document.createElement('div');
            cell.className = 'card-cell';
            
            if (col === 2 && row === 2) {
                cell.innerHTML = '<span class="free-space">FREE</span>';
                cell.classList.add('free');
            } else {
                const select = document.createElement('select');
                const [min, max] = getNumberRangeForColumn(col);
                
                for (let num = min; num <= max; num++) {
                    const option = document.createElement('option');
                    option.value = num;
                    option.textContent = num;
                    if (card.numbers[col][row] === num) {
                        option.selected = true;
                    }
                    select.appendChild(option);
                }
                
                select.dataset.col = col;
                select.dataset.row = row;
                cell.appendChild(select);
            }
            
            grid.appendChild(cell);
        }
    }
}

document.getElementById('randomize-card-btn').addEventListener('click', () => {
    const card = currentUser.cards[currentEditingCardIndex];
    card.numbers = generateRandomCard();
    showCardEditor(card);
});

document.getElementById('save-card-btn').addEventListener('click', async () => {
    const card = currentUser.cards[currentEditingCardIndex];
    const selects = document.querySelectorAll('#editor-grid select');
    
    // Check for duplicates
    const usedNumbers = new Set();
    let hasDuplicate = false;
    
    selects.forEach(select => {
        const num = parseInt(select.value);
        if (usedNumbers.has(num)) {
            hasDuplicate = true;
        }
        usedNumbers.add(num);
    });
    
    if (hasDuplicate) {
        alert('Duplicate numbers detected! Each number must be unique.');
        return;
    }
    
    // Save the card
    selects.forEach(select => {
        const col = parseInt(select.dataset.col);
        const row = parseInt(select.dataset.row);
        card.numbers[col][row] = parseInt(select.value);
    });
    
    await updatePlayerInDB();
    document.getElementById('card-editor-modal').style.display = 'none';
    updateCardsDisplay();
});

document.getElementById('delete-card-btn').addEventListener('click', async () => {
    if (confirm('Delete this card? You will get a refund of 50 currency.')) {
        currentUser.currency += 50;
        currentUser.cards.splice(currentEditingCardIndex, 1);
        
        await updatePlayerInDB();
        await updateRoomPot(-50);
        
        document.getElementById('card-editor-modal').style.display = 'none';
        updateCardsDisplay();
        document.getElementById('lobby-currency-display').textContent = currentUser.currency;
    }
});

document.getElementById('cancel-edit-btn').addEventListener('click', () => {
    document.getElementById('card-editor-modal').style.display = 'none';
});

async function setReady() {
    if (currentUser.cards.length === 0) {
        alert('You need at least one card to be ready');
        return;
    }
    
    currentUser.isReady = true;
    await updatePlayerInDB();
    
    document.getElementById('ready-btn').style.display = 'none';
    document.getElementById('unready-btn').style.display = 'block';
    
    checkAllReady();
}

async function setUnready() {
    currentUser.isReady = false;
    await updatePlayerInDB();
    
    document.getElementById('ready-btn').style.display = 'block';
    document.getElementById('unready-btn').style.display = 'none';
}

async function checkAllReady() {
    const activePlayers = allPlayers.filter(p => !p.is_spectator);
    const allReady = activePlayers.length > 0 && activePlayers.every(p => p.is_ready);
    
    if (allReady && currentUser.isCreator) {
        setTimeout(() => startGame(), 1000);
    }
}

async function forceStartGame() {
    await startGame();
}

async function startGame() {
    // Generate shuffled number sequence
    const allNumbers = Array.from({ length: 75 }, (_, i) => i + 1);
    const shuffledSequence = shuffleArray(allNumbers);
    
    await supabase
        .from('rooms')
        .update({
            state: 'playing',
            drawn_numbers: [],
            number_sequence: shuffledSequence,
            current_draw_index: -1
        })
        .eq('id', currentRoom.id);
    
    currentRoom.state = 'playing';
    currentRoom.drawnNumbers = [];
    
    showGameScreen();
    startNumberDrawing();
}

// ===== GAME SCREEN =====
function showGameScreen() {
    showScreen('game-screen');
    document.getElementById('game-room-code').textContent = currentRoom.code;
    document.getElementById('game-mode-display').textContent = currentRoom.mode === 'traditional' ? 'Traditional' : 'Blackout';
    document.getElementById('game-currency-display').textContent = currentUser.currency;
    
    displayPlayerCards();
    displayOtherPlayers();
    updateRecentNumbers();
}

function displayPlayerCards() {
    const container = document.getElementById('game-cards-container');
    container.innerHTML = '';
    
    currentUser.cards.forEach((card, cardIndex) => {
        const cardDiv = document.createElement('div');
        cardDiv.className = 'bingo-card';
        
        const header = document.createElement('div');
        header.className = 'card-header-row';
        ['B', 'I', 'N', 'G', 'O'].forEach(letter => {
            const h = document.createElement('div');
            h.className = 'card-header';
            h.textContent = letter;
            header.appendChild(h);
        });
        cardDiv.appendChild(header);
        
        const grid = document.createElement('div');
        grid.className = 'card-grid';
        
        for (let row = 0; row < 5; row++) {
            for (let col = 0; col < 5; col++) {
                const cell = document.createElement('div');
                cell.className = 'card-cell';
                
                if (col === 2 && row === 2) {
                    cell.innerHTML = '<span class="free-space">FREE</span>';
                    cell.classList.add('marked', 'free');
                } else {
                    cell.textContent = card.numbers[col][row];
                    if (card.marks[col][row]) {
                        cell.classList.add('marked');
                    }
                    
                    cell.addEventListener('click', () => toggleMark(cardIndex, col, row));
                }
                
                grid.appendChild(cell);
            }
        }
        
        cardDiv.appendChild(grid);
        container.appendChild(cardDiv);
    });
}

async function toggleMark(cardIndex, col, row) {
    const card = currentUser.cards[cardIndex];
    card.marks[col][row] = !card.marks[col][row];
    
    await updatePlayerInDB();
    displayPlayerCards();
}

function displayOtherPlayers() {
    const container = document.getElementById('other-players-container');
    container.innerHTML = '';
    
    allPlayers.forEach(player => {
        if (player.id === currentUser.id) return;
        
        const playerDiv = document.createElement('div');
        playerDiv.className = 'other-player';
        
        const circle = document.createElement('div');
        circle.className = 'player-circle';
        circle.textContent = player.username.charAt(0).toUpperCase();
        
        const name = document.createElement('div');
        name.className = 'player-name';
        name.textContent = player.username;
        
        const cardsDiv = document.createElement('div');
        cardsDiv.className = 'player-cards-boxes';
        
        const cardCount = (player.cards || []).length;
        for (let i = 0; i < cardCount; i++) {
            const box = document.createElement('div');
            box.className = 'card-box';
            cardsDiv.appendChild(box);
        }
        
        playerDiv.appendChild(circle);
        playerDiv.appendChild(name);
        playerDiv.appendChild(cardsDiv);
        
        container.appendChild(playerDiv);
    });
}

function updateRecentNumbers() {
    const container = document.getElementById('recent-numbers');
    container.innerHTML = '<span>Recent: </span>';
    
    const recent = currentRoom.drawnNumbers.slice(-10);
    recent.forEach(num => {
        const span = document.createElement('span');
        span.className = 'recent-number';
        span.textContent = num;
        container.appendChild(span);
    });
}

// ===== NUMBER DRAWING =====
function startNumberDrawing() {
    // Clear any existing interval first
    if (drawingInterval) {
        clearInterval(drawingInterval);
        drawingInterval = null;
    }
    
    // Only the creator advances the index
    if (currentUser.isCreator) {
        const totalCycleDuration = 10 * 1000; // 10 seconds total per number
        
        // Draw first number immediately
        setTimeout(() => {
            drawNumber();
        }, 100);
        
        // Then continue drawing every 10 seconds
        drawingInterval = setInterval(() => {
            drawNumber();
        }, totalCycleDuration);
    }
}

async function drawNumber() {
    // Only creator should call this
    if (!currentUser.isCreator) return;
    
    try {
        // Get current room data to check the sequence
        const { data: roomData, error } = await supabase
            .from('rooms')
            .select('number_sequence, current_draw_index, state')
            .eq('id', currentRoom.id)
            .single();
        
        if (error || !roomData || !roomData.number_sequence) {
            console.error('Error fetching room data:', error);
            return;
        }
        
        // Stop if game has ended
        if (roomData.state !== 'playing') {
            if (drawingInterval) {
                clearInterval(drawingInterval);
                drawingInterval = null;
            }
            return;
        }
        
        const nextIndex = (roomData.current_draw_index ?? -1) + 1;
        
        // Check if we've drawn all numbers
        if (nextIndex >= roomData.number_sequence.length) {
            if (drawingInterval) {
                clearInterval(drawingInterval);
                drawingInterval = null;
            }
            return;
        }
        
        // Increment the index - everyone will see this change via realtime
        await supabase
            .from('rooms')
            .update({ current_draw_index: nextIndex })
            .eq('id', currentRoom.id);
            
    } catch (err) {
        console.error('Error in drawNumber:', err);
    }
}

function animateNumberDraw(finalNumber) {
    const letterDisplay = document.getElementById('letter-display');
    const numberDisplay = document.getElementById('number-value-display');
    const container = document.getElementById('current-number-display');
    
    const letters = ['B', 'I', 'N', 'G', 'O'];
    let elapsed = 0;
    const spinDuration = 7000; // 7 seconds of spinning
    let currentIntervalSpeed = 50;
    
    // Clear any existing animation
    container.classList.remove('pulse-animation', 'final-number');
    
    const animationInterval = setInterval(() => {
        const randomNum = Math.floor(Math.random() * 75) + 1;
        const randomLetter = letters[Math.floor(Math.random() * 5)];
        
        letterDisplay.textContent = randomLetter;
        numberDisplay.textContent = randomNum;
        
        elapsed += currentIntervalSpeed;
        
        // Gradually slow down for suspense
        if (elapsed < 2000) {
            currentIntervalSpeed = 50;
        } else if (elapsed < 4000) {
            currentIntervalSpeed = 80;
        } else if (elapsed < 6000) {
            currentIntervalSpeed = 150;
        } else {
            currentIntervalSpeed = 300;
        }
        
        if (elapsed >= spinDuration) {
            clearInterval(animationInterval);
            
            // Show final number with emphasis
            const finalLetter = letters[Math.floor((finalNumber - 1) / 15)];
            letterDisplay.textContent = finalLetter;
            numberDisplay.textContent = finalNumber;
            
            // Add final number styling
            container.classList.add('final-number');
            
            // Pulse animation for 2 seconds
            setTimeout(() => {
                container.classList.add('pulse-animation');
            }, 100);
            
            // Remove pulse after 2 seconds, keep final-number styling
            setTimeout(() => {
                container.classList.remove('pulse-animation');
            }, 2100);
        }
    }, currentIntervalSpeed);
}

// ===== BINGO VERIFICATION =====
document.getElementById('bingo-btn').addEventListener('click', claimBingo);

async function claimBingo() {
    const timestamp = Date.now();
    
    for (let cardIndex = 0; cardIndex < currentUser.cards.length; cardIndex++) {
        const card = currentUser.cards[cardIndex];
        const result = verifyBingo(card);
        
        if (result.isValid) {
            await supabase
                .from('bingo_claims')
                .insert({
                    room_id: currentRoom.id,
                    player_id: currentUser.id,
                    player_username: currentUser.username,
                    timestamp: timestamp,
                    is_valid: true,
                    card_index: cardIndex
                });
            
            return;
        }
    }
    
    // No valid bingo found
    const penalty = Math.floor(currentUser.currency * 0.2);
    currentUser.currency -= penalty;
    
    await updatePlayerInDB();
    
    await supabase
        .from('bingo_claims')
        .insert({
            room_id: currentRoom.id,
            player_id: currentUser.id,
            player_username: currentUser.username,
            timestamp: timestamp,
            is_valid: false,
            penalty: penalty
        });
    
    showFailedBingoNotification(`${currentUser.username} failed bingo attempt - penalty ${penalty}`);
    document.getElementById('game-currency-display').textContent = currentUser.currency;
}

function verifyBingo(card) {
    const marks = card.marks;
    const numbers = card.numbers;
    
    // Check if all marked numbers are in drawn numbers
    for (let col = 0; col < 5; col++) {
        for (let row = 0; row < 5; row++) {
            if (col === 2 && row === 2) continue; // Skip free space
            
            if (marks[col][row] && !currentRoom.drawnNumbers.includes(numbers[col][row])) {
                return { isValid: false, wrongMarks: [[col, row]] };
            }
        }
    }
    
    if (currentRoom.mode === 'traditional') {
        // Check rows
        for (let row = 0; row < 5; row++) {
            if (marks[0][row] && marks[1][row] && marks[2][row] && marks[3][row] && marks[4][row]) {
                return { isValid: true };
            }
        }
        
        // Check columns
        for (let col = 0; col < 5; col++) {
            if (marks[col][0] && marks[col][1] && marks[col][2] && marks[col][3] && marks[col][4]) {
                return { isValid: true };
            }
        }
        
        // Check diagonals
        if (marks[0][0] && marks[1][1] && marks[2][2] && marks[3][3] && marks[4][4]) {
            return { isValid: true };
        }
        if (marks[0][4] && marks[1][3] && marks[2][2] && marks[3][1] && marks[4][0]) {
            return { isValid: true };
        }
    } else if (currentRoom.mode === 'blackout') {
        // Check all cells
        for (let col = 0; col < 5; col++) {
            for (let row = 0; row < 5; row++) {
                if (!marks[col][row]) {
                    return { isValid: false };
                }
            }
        }
        return { isValid: true };
    }
    
    return { isValid: false };
}

function showFailedBingoNotification(message) {
    const notification = document.getElementById('failed-bingo-notification');
    notification.textContent = message;
    notification.style.display = 'block';
    
    setTimeout(() => {
        notification.style.display = 'none';
    }, 3000);
}

// Listen for bingo claims
supabase
    .channel('bingo_claims')
    .on('postgres_changes', {
        event: 'INSERT',
        schema: 'public',
        table: 'bingo_claims'
    }, async (payload) => {
        const claim = payload.new;
        
        if (claim.room_id !== currentRoom.id) return;
        
        if (claim.is_valid) {
            await handleWinner(claim);
        } else {
            showFailedBingoNotification(`${claim.player_username} failed bingo - penalty ${claim.penalty}`);
        }
    })
    .subscribe();

async function handleWinner(claim) {
    if (drawingInterval) {
        clearInterval(drawingInterval);
    }
    
    await supabase
        .from('rooms')
        .update({ state: 'ended' })
        .eq('id', currentRoom.id);
    
    const winnerText = `${claim.player_username} wins!`;
    const potText = `Prize: ${currentRoom.pot} currency`;
    
    document.getElementById('winner-text').textContent = winnerText;
    document.getElementById('pot-text').textContent = potText;
    document.getElementById('game-over-modal').style.display = 'flex';
    
    if (claim.player_id === currentUser.id) {
        currentUser.currency += currentRoom.pot;
        await updatePlayerInDB();
    }
    
    if (currentUser.isCreator) {
        document.getElementById('next-round-controls').style.display = 'block';
    }
}

document.getElementById('close-modal-btn').addEventListener('click', () => {
    document.getElementById('game-over-modal').style.display = 'none';
});

document.getElementById('next-round-btn').addEventListener('click', startNextRound);

async function startNextRound() {
    // Reset all players
    await supabase
        .from('players')
        .update({
            is_ready: false,
            cards: supabase.rpc('array_to_json', { arr: [] }) // Keep cards but clear marks
        })
        .eq('room_id', currentRoom.id);
    
    // Reset room
    await supabase
        .from('rooms')
        .update({
            state: 'lobby',
            pot: 0,
            drawn_numbers: []
        })
        .eq('id', currentRoom.id);
    
    // Reset local state
    currentUser.isReady = false;
    currentUser.cards.forEach(card => {
        card.marks = Array(5).fill(null).map(() => Array(5).fill(false));
        card.marks[2][2] = true; // Free space
    });
    
    document.getElementById('game-over-modal').style.display = 'none';
    showLobbyScreen();
}

// ===== SUPABASE TABLE SCHEMAS =====
/*
-- rooms table
create table rooms (
  id bigserial primary key,
  code text unique not null,
  mode text not null, -- 'traditional' or 'blackout'
  state text not null, -- 'lobby', 'playing', 'ended'
  creator_id text not null,
  pot integer default 0,
  drawn_numbers integer[] default array[]::integer[],
  created_at timestamp with time zone default now()
);

-- players table
create table players (
  id text primary key,
  room_id bigint references rooms(id) on delete cascade,
  username text not null,
  currency integer default 500,
  cards jsonb default '[]'::jsonb,
  is_ready boolean default false,
  is_spectator boolean default false,
  connected boolean default true,
  updated_at timestamp with time zone default now()
);

-- bingo_claims table
create table bingo_claims (
  id bigserial primary key,
  room_id bigint references rooms(id) on delete cascade,
  player_id text not null,
  player_username text not null,
  timestamp bigint not null,
  is_valid boolean not null,
  card_index integer,
  penalty integer default 0,
  created_at timestamp with time zone default now()
);

-- Enable realtime
alter publication supabase_realtime add table rooms;
alter publication supabase_realtime add table players;
alter publication supabase_realtime add table bingo_claims;

-- Add new columns to rooms table
ALTER TABLE rooms 
ADD COLUMN number_sequence integer[] DEFAULT NULL,
ADD COLUMN current_draw_index integer DEFAULT -1;
*/