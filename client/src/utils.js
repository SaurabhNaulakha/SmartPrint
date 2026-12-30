export const msg = e => e.response?.data?.error || 'Cannot reach the server. Please try again.';
export const rupees = p => '₹' + (Number(p || 0) / 100).toFixed(2);
