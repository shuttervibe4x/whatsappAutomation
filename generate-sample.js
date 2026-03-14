// Generate a sample Excel file for testing
const xlsx = require('xlsx');
const path = require('path');

const data = [
  { 'Business Name': 'Pizza Palace', 'Phone Number': '919876543210', 'Address': '123 Main St, Mumbai', 'Google Maps Link': 'https://maps.google.com', 'Website': 'No' },
  { 'Business Name': 'Green Garden Cafe', 'Phone Number': '919812345678', 'Address': '45 Garden Rd, Delhi', 'Google Maps Link': 'https://maps.google.com', 'Website': 'No' },
  { 'Business Name': 'Royal Bakery', 'Phone Number': '919898765432', 'Address': '7 Baker Lane, Pune', 'Google Maps Link': 'https://maps.google.com', 'Website': 'Yes' },
  { 'Business Name': 'Sunrise Salon', 'Phone Number': '919123456789', 'Address': '88 Beauty Blvd, Chennai', 'Google Maps Link': 'https://maps.google.com', 'Website': 'No' },
  { 'Business Name': 'Tech Fix Hub', 'Phone Number': '919056789012', 'Address': '22 Circuit Ave, Bangalore', 'Google Maps Link': 'https://maps.google.com', 'Website': 'No' },
];

const ws = xlsx.utils.json_to_sheet(data);
const wb = xlsx.utils.book_new();
xlsx.utils.book_append_sheet(wb, ws, 'Contacts');
const outPath = path.join(__dirname, 'sample.xlsx');
xlsx.writeFile(wb, outPath);
console.log('✓ sample.xlsx created at', outPath);
