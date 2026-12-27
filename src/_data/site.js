/**
 * Données globales du site, chargées depuis l'instantané synchronisé de Google Drive.
 */
const { loadDriveData } = require("../../scripts/lib/load-drive-data");

module.exports = () => loadDriveData().site;
