// The level map's words in the seven languages MapNG speaks (en, de, es, fr, it, pl, ru), picked by the game's
// language (levelmap.lua uiState().lang, e.g. "de-DE"); English for any other.
const T = {
  en: {
    title: "Map", search: "Search streets and places", noResults: "Nothing found", close: "Close",
    route: "Route", noRoute: "Click the map to plan a route. Shift-click adds a stop.", clear: "Clear route",
    goHere: "Go here", addStop: "Add stop", teleport: "Teleport here", follow: "Follow car", gameMap: "Game map",
    layers: "Layers", roads: "Roads", labels: "Street names", fuel: "Fuel", charging: "Charging", busStops: "Bus stops",
    places: "Places", style: "Style", satellite: "Satellite", street: "Street", dark: "Dark",
    planning: "Planning...", noWay: "No road route there", noStart: "No road near the car", noGraph: "This level has no road graph",
    arrival: "Arrival", left: "left", stops: "Stops", remove: "Remove", destination: "Destination", here: "Here",
    kinds: { street: "Street", fuel: "Fuel", charging: "Charging", bus_stop: "Bus stop", place: "Place", building: "Building" },
    help: "Drag to move, wheel to zoom, right-click for more. M closes.", loading: "Loading the map...",
  },
  de: {
    title: "Karte", search: "Straßen und Orte suchen", noResults: "Nichts gefunden", close: "Schließen",
    route: "Route", noRoute: "Klicke auf die Karte, um eine Route zu planen. Umschalt-Klick fügt einen Halt hinzu.", clear: "Route löschen",
    goHere: "Hierhin fahren", addStop: "Halt hinzufügen", teleport: "Hierher teleportieren", follow: "Auto folgen", gameMap: "Spielkarte",
    layers: "Ebenen", roads: "Straßen", labels: "Straßennamen", fuel: "Tankstellen", charging: "Ladestationen", busStops: "Bushaltestellen",
    places: "Orte", style: "Stil", satellite: "Satellit", street: "Straße", dark: "Dunkel",
    planning: "Plane...", noWay: "Keine Straßenroute dorthin", noStart: "Keine Straße beim Auto", noGraph: "Diese Karte hat kein Straßennetz",
    arrival: "Ankunft", left: "übrig", stops: "Halte", remove: "Entfernen", destination: "Ziel", here: "Hier",
    kinds: { street: "Straße", fuel: "Tankstelle", charging: "Ladestation", bus_stop: "Bushaltestelle", place: "Ort", building: "Gebäude" },
    help: "Ziehen zum Verschieben, Mausrad zum Zoomen, Rechtsklick für mehr. M schließt.", loading: "Karte wird geladen...",
  },
  es: {
    title: "Mapa", search: "Buscar calles y lugares", noResults: "Sin resultados", close: "Cerrar",
    route: "Ruta", noRoute: "Haz clic en el mapa para planear una ruta. Mayús+clic añade una parada.", clear: "Borrar ruta",
    goHere: "Ir aquí", addStop: "Añadir parada", teleport: "Teletransportar aquí", follow: "Seguir coche", gameMap: "Mapa del juego",
    layers: "Capas", roads: "Carreteras", labels: "Nombres de calles", fuel: "Gasolineras", charging: "Puntos de carga", busStops: "Paradas de autobús",
    places: "Lugares", style: "Estilo", satellite: "Satélite", street: "Calles", dark: "Oscuro",
    planning: "Planeando...", noWay: "No hay ruta por carretera", noStart: "No hay carretera cerca del coche", noGraph: "Este nivel no tiene red de carreteras",
    arrival: "Llegada", left: "restante", stops: "Paradas", remove: "Quitar", destination: "Destino", here: "Aquí",
    kinds: { street: "Calle", fuel: "Gasolinera", charging: "Punto de carga", bus_stop: "Parada de autobús", place: "Lugar", building: "Edificio" },
    help: "Arrastra para mover, rueda para zoom, clic derecho para más. M cierra.", loading: "Cargando el mapa...",
  },
  fr: {
    title: "Carte", search: "Rechercher rues et lieux", noResults: "Aucun résultat", close: "Fermer",
    route: "Itinéraire", noRoute: "Cliquez sur la carte pour planifier un itinéraire. Maj+clic ajoute une étape.", clear: "Effacer l'itinéraire",
    goHere: "Aller ici", addStop: "Ajouter une étape", teleport: "Se téléporter ici", follow: "Suivre la voiture", gameMap: "Carte du jeu",
    layers: "Calques", roads: "Routes", labels: "Noms de rues", fuel: "Carburant", charging: "Recharge", busStops: "Arrêts de bus",
    places: "Lieux", style: "Style", satellite: "Satellite", street: "Plan", dark: "Sombre",
    planning: "Calcul...", noWay: "Aucun itinéraire routier", noStart: "Aucune route près de la voiture", noGraph: "Ce niveau n'a pas de réseau routier",
    arrival: "Arrivée", left: "restant", stops: "Étapes", remove: "Retirer", destination: "Destination", here: "Ici",
    kinds: { street: "Rue", fuel: "Station-service", charging: "Borne de recharge", bus_stop: "Arrêt de bus", place: "Lieu", building: "Bâtiment" },
    help: "Glisser pour déplacer, molette pour zoomer, clic droit pour plus. M ferme.", loading: "Chargement de la carte...",
  },
  it: {
    title: "Mappa", search: "Cerca strade e luoghi", noResults: "Nessun risultato", close: "Chiudi",
    route: "Percorso", noRoute: "Clicca sulla mappa per pianificare un percorso. Maiusc+clic aggiunge una tappa.", clear: "Cancella percorso",
    goHere: "Vai qui", addStop: "Aggiungi tappa", teleport: "Teletrasporta qui", follow: "Segui l'auto", gameMap: "Mappa del gioco",
    layers: "Livelli", roads: "Strade", labels: "Nomi delle strade", fuel: "Carburante", charging: "Ricarica", busStops: "Fermate bus",
    places: "Luoghi", style: "Stile", satellite: "Satellite", street: "Stradale", dark: "Scuro",
    planning: "Pianificazione...", noWay: "Nessun percorso stradale", noStart: "Nessuna strada vicino all'auto", noGraph: "Questo livello non ha una rete stradale",
    arrival: "Arrivo", left: "rimanenti", stops: "Tappe", remove: "Rimuovi", destination: "Destinazione", here: "Qui",
    kinds: { street: "Strada", fuel: "Distributore", charging: "Stazione di ricarica", bus_stop: "Fermata bus", place: "Luogo", building: "Edificio" },
    help: "Trascina per spostare, rotella per lo zoom, clic destro per altro. M chiude.", loading: "Caricamento della mappa...",
  },
  pl: {
    title: "Mapa", search: "Szukaj ulic i miejsc", noResults: "Nic nie znaleziono", close: "Zamknij",
    route: "Trasa", noRoute: "Kliknij mapę, aby zaplanować trasę. Shift+klik dodaje przystanek.", clear: "Usuń trasę",
    goHere: "Jedź tutaj", addStop: "Dodaj przystanek", teleport: "Teleportuj tutaj", follow: "Śledź auto", gameMap: "Mapa gry",
    layers: "Warstwy", roads: "Drogi", labels: "Nazwy ulic", fuel: "Stacje paliw", charging: "Ładowanie", busStops: "Przystanki autobusowe",
    places: "Miejsca", style: "Styl", satellite: "Satelita", street: "Ulice", dark: "Ciemny",
    planning: "Planowanie...", noWay: "Brak trasy drogowej", noStart: "Brak drogi przy aucie", noGraph: "Ten poziom nie ma sieci dróg",
    arrival: "Przyjazd", left: "zostało", stops: "Przystanki", remove: "Usuń", destination: "Cel", here: "Tutaj",
    kinds: { street: "Ulica", fuel: "Stacja paliw", charging: "Stacja ładowania", bus_stop: "Przystanek", place: "Miejsce", building: "Budynek" },
    help: "Przeciągnij, by przesunąć, kółko, by przybliżyć, prawy klik, by więcej. M zamyka.", loading: "Wczytywanie mapy...",
  },
  ru: {
    title: "Карта", search: "Поиск улиц и мест", noResults: "Ничего не найдено", close: "Закрыть",
    route: "Маршрут", noRoute: "Нажмите на карту, чтобы построить маршрут. Shift+клик добавляет остановку.", clear: "Сбросить маршрут",
    goHere: "Ехать сюда", addStop: "Добавить остановку", teleport: "Телепорт сюда", follow: "Следить за машиной", gameMap: "Карта игры",
    layers: "Слои", roads: "Дороги", labels: "Названия улиц", fuel: "Заправки", charging: "Зарядка", busStops: "Автобусные остановки",
    places: "Места", style: "Стиль", satellite: "Спутник", street: "Схема", dark: "Тёмная",
    planning: "Построение...", noWay: "Нет пути по дорогам", noStart: "Рядом с машиной нет дороги", noGraph: "В этом уровне нет дорожной сети",
    arrival: "Прибытие", left: "осталось", stops: "Остановки", remove: "Убрать", destination: "Пункт назначения", here: "Здесь",
    kinds: { street: "Улица", fuel: "Заправка", charging: "Зарядная станция", bus_stop: "Автобусная остановка", place: "Место", building: "Здание" },
    help: "Перетащите для перемещения, колесо для масштаба, правый клик для меню. M закрывает.", loading: "Загрузка карты...",
  },
}

export const LANGS = Object.keys(T)

/** The words for a game language ("de-DE", "pl", ...): English where it is not one of the seven. */
export function words(lang) {
  const k = String(lang || "en").slice(0, 2).toLowerCase()
  return T[k] || T.en
}
