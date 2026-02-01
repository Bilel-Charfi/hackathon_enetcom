const bcrypt = require('bcryptjs');

const password = 'Admin@123';

// Generate new hash
const salt = bcrypt.genSaltSync(10);
const hash = bcrypt.hashSync(password, salt);

console.log('=================================');
console.log('Password:', password);
console.log('New Hash:', hash);
console.log('Hash Length:', hash.length);
console.log('=================================');
console.log('');
console.log('Run this SQL command:');
console.log('');
console.log(`UPDATE users SET password = '${hash}' WHERE email = 'admin@forumenetcom.tn';`);
console.log('');

// Verify it works
const isMatch = bcrypt.compareSync(password, hash);
console.log('Verification test:', isMatch ? '✅ PASS' : '❌ FAIL');